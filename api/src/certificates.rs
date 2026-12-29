//! Metadata only. File bytes stay on the normal versioned content route.
use base64ct::{Base64, Base64Unpadded, Encoding};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs::File,
    io::{self, Read},
    net::{Ipv4Addr, Ipv6Addr},
};
use x509_cert::{
    Certificate, SubjectPublicKeyInfo,
    der::{Decode, asn1::ObjectIdentifier, oid::db::DB, pem},
    ext::pkix::{BasicConstraints, SubjectAltName, name::GeneralName},
    request::CertReq,
};

const LIMIT: usize = 256 * 1024;
const MAX_BLOCKS: usize = 16;

pub fn summary(file: File) -> io::Result<Value> {
    let mut bytes = Vec::new();
    file.take(LIMIT as u64 + 1).read_to_end(&mut bytes)?;
    Ok(parse(&bytes))
}

fn algorithm(oid: ObjectIdentifier) -> String {
    match oid.to_string().as_str() {
        "1.2.840.113549.1.1.1" => "RSA".into(),
        "1.2.840.10045.2.1" => "Elliptic curve".into(),
        "1.3.101.112" => "Ed25519".into(),
        "1.3.101.113" => "Ed448".into(),
        _ => DB
            .by_oid(&oid)
            .map(str::to_owned)
            .unwrap_or_else(|| oid.to_string()),
    }
}

fn public_key(key: &SubjectPublicKeyInfo) -> String {
    let name = algorithm(key.algorithm.oid);
    if let Some(curve) = key
        .algorithm
        .parameters
        .as_ref()
        .and_then(|p| p.decode_as::<ObjectIdentifier>().ok())
    {
        return format!("{name} · {}", algorithm(curve));
    }
    name
}

fn alternative_names(names: SubjectAltName) -> Vec<String> {
    names
        .0
        .into_iter()
        .filter_map(|name| match name {
            GeneralName::DnsName(v)
            | GeneralName::Rfc822Name(v)
            | GeneralName::UniformResourceIdentifier(v) => Some(v.to_string()),
            GeneralName::IpAddress(v) => match v.as_bytes() {
                [a, b, c, d] => Some(Ipv4Addr::new(*a, *b, *c, *d).to_string()),
                bytes => Some(Ipv6Addr::from(<[u8; 16]>::try_from(bytes).ok()?).to_string()),
            },
            _ => None,
        })
        .take(100)
        .collect()
}

fn certificate(cert: Certificate, bytes: &[u8]) -> Value {
    let tbs = cert.tbs_certificate();
    let names = tbs
        .get_extension::<SubjectAltName>()
        .ok()
        .flatten()
        .map(|(_, names)| alternative_names(names))
        .unwrap_or_default();
    let ca = tbs
        .get_extension::<BasicConstraints>()
        .ok()
        .flatten()
        .is_some_and(|(_, bc)| bc.ca);
    json!({
        "title":if ca {"X.509 certificate authority"} else {"X.509 certificate"},
        "from":tbs.validity().not_before.to_unix_duration().as_secs(),
        "until":tbs.validity().not_after.to_unix_duration().as_secs(),
        "names":names,
        "fields":[
            ["Subject",tbs.subject().to_string()],
            ["Issuer",tbs.issuer().to_string()],
            ["Serial number",tbs.serial_number().to_string()],
            ["Public key",public_key(tbs.subject_public_key_info())],
            ["Signature",algorithm(cert.signature_algorithm().oid)],
            ["SHA-256",format!("{:X}",Sha256::digest(bytes))],
        ]
    })
}

fn der_block(bytes: &[u8]) -> Option<Value> {
    if let Ok(cert) = Certificate::from_der(bytes) {
        return Some(certificate(cert, bytes));
    }
    if let Ok(csr) = CertReq::from_der(bytes) {
        return Some(json!({"title":"Certificate signing request","fields":[
            ["Subject",csr.info.subject.to_string()],
            ["Public key",public_key(&csr.info.public_key)],
            ["Signature",algorithm(csr.algorithm.oid)]
        ]}));
    }
    if let Ok(key) = SubjectPublicKeyInfo::from_der(bytes) {
        return Some(
            json!({"title":"Public key","fields":[["Algorithm",public_key(&key)],["SHA-256",format!("{:X}",Sha256::digest(bytes))]]}),
        );
    }
    if let Ok(key) = pkcs8::PrivateKeyInfoRef::from_der(bytes) {
        return Some(
            json!({"title":"Private key","fields":[["Format","PKCS #8"],["Algorithm",algorithm(key.algorithm.oid)]]}),
        );
    }
    None
}

// SSH length-prefixed strings. For OpenSSH private files read only the
// unencrypted header and public key, never the private section.
fn ssh_string<'a>(input: &mut &'a [u8]) -> Option<&'a [u8]> {
    let (length, rest) = input.split_first_chunk::<4>()?;
    let (value, rest) = rest.split_at_checked(u32::from_be_bytes(*length) as usize)?;
    *input = rest;
    Some(value)
}

fn ssh_key(blob: &[u8], encrypted: Option<bool>) -> Option<Value> {
    let alg = match ssh_string(&mut &blob[..])? {
        b"ssh-ed25519" => "Ed25519",
        b"ssh-rsa" => "RSA",
        b"ssh-dss" => "DSA",
        b"ecdsa-sha2-nistp256" => "ECDSA · P-256",
        b"ecdsa-sha2-nistp384" => "ECDSA · P-384",
        b"ecdsa-sha2-nistp521" => "ECDSA · P-521",
        b"sk-ssh-ed25519@openssh.com" => "Ed25519 · security key",
        b"sk-ecdsa-sha2-nistp256@openssh.com" => "ECDSA · security key",
        _ => return None,
    };
    let mut fields = vec![["Algorithm".to_owned(), alg.to_owned()]];
    if let Some(encrypted) = encrypted {
        fields.push([
            "Encrypted".into(),
            if encrypted { "Yes" } else { "No" }.into(),
        ]);
    }
    fields.push([
        "Public fingerprint".into(),
        format!(
            "SHA256:{}",
            Base64Unpadded::encode_string(&Sha256::digest(blob))
        ),
    ]);
    Some(
        json!({"title":if encrypted.is_some() {"OpenSSH private key"} else {"SSH public key"},"fields":fields}),
    )
}

fn openssh(bytes: &[u8]) -> Option<Value> {
    let mut buf = bytes.strip_prefix(b"openssh-key-v1\0")?;
    let encrypted = ssh_string(&mut buf)? != b"none";
    ssh_string(&mut buf)?; // KDF name
    ssh_string(&mut buf)?; // KDF options
    buf = buf.strip_prefix(&1u32.to_be_bytes())?;
    ssh_key(ssh_string(&mut buf)?, Some(encrypted))
}

fn ssh_public(line: &str) -> Option<Value> {
    let mut parts = line.split_ascii_whitespace();
    let algorithm = parts.next()?;
    let encoded = parts.next()?;
    if !["ssh-", "ecdsa-", "sk-"]
        .iter()
        .any(|p| algorithm.starts_with(p))
    {
        return None;
    }
    let blob = Base64::decode_vec(encoded)
        .or_else(|_| Base64Unpadded::decode_vec(encoded))
        .ok()?;
    if ssh_string(&mut blob.as_slice())? != algorithm.as_bytes() {
        return None;
    }
    ssh_key(&blob, None)
}

fn pem_block(block: &str) -> Option<Value> {
    let label = block
        .lines()
        .next()?
        .strip_prefix("-----BEGIN ")?
        .strip_suffix("-----")?;
    let end = format!("-----END {label}-----");
    let (body, _) = block.split_once(&end)?;
    let encoded = &block.as_bytes()[..body.len() + end.len()];
    // OpenSSH uses a different line width than RFC 7468.
    if label == "OPENSSH PRIVATE KEY" {
        let data = body.lines().skip(1).map(str::trim).collect::<String>();
        return Base64::decode_vec(&data).ok().and_then(|b| openssh(&b));
    }
    if let Ok((_, der)) = pem::decode_vec(encoded)
        && let Some(parsed) = der_block(&der)
    {
        return Some(parsed);
    }
    let title = match label {
        "ENCRYPTED PRIVATE KEY" => "Encrypted private key",
        "RSA PRIVATE KEY" => "RSA private key",
        "EC PRIVATE KEY" => "EC private key",
        "DSA PRIVATE KEY" => "DSA private key",
        "RSA PUBLIC KEY" => "RSA public key",
        _ => return None,
    };
    Some(json!({"title":title,"fields":[["Format","PEM header"]]}))
}

// age uses a binary envelope or a PEM-style wrapper. Check only the version
// line, even when the file is larger than the inspection limit.
fn age_summary(bytes: &[u8]) -> Option<Value> {
    const HEADER: &[u8] = b"age-encryption.org/v1\n";
    let binary = bytes.starts_with(HEADER);
    if !binary {
        let body = bytes
            .trim_ascii_start()
            .strip_prefix(b"-----BEGIN AGE ENCRYPTED FILE-----")?;
        let body = body
            .strip_prefix(b"\r")
            .unwrap_or(body)
            .strip_prefix(b"\n")?;
        // Decode just enough complete base64 groups to cover the header.
        const GROUPS: usize = HEADER.len().div_ceil(3);
        let prefix = body.get(..GROUPS * 4)?;
        let mut decoded = [0; GROUPS * 3];
        if !Base64::decode(prefix, &mut decoded)
            .ok()?
            .starts_with(HEADER)
        {
            return None;
        }
    }
    let encoding = if binary { "Binary" } else { "ASCII armor" };
    Some(json!({
        "blocks": [{
            "kind": "age",
            "title": "Encrypted with age",
            "fields": [["Format", "age v1"], ["Encoding", encoding]]
        }],
        "binary": binary,
        "limited": false
    }))
}

fn parse(bytes: &[u8]) -> Value {
    if let Some(info) = age_summary(bytes) {
        return info;
    }
    let text = std::str::from_utf8(bytes)
        .ok()
        .filter(|s| !s.contains('\0'));
    let mut blocks = Vec::new();
    let mut limited = bytes.len() > LIMIT;
    if !limited {
        if let Some(s) = text {
            let mut starts = s.match_indices("-----BEGIN ").map(|(i, _)| i).peekable();
            while let Some(start) = starts.next() {
                if blocks.len() == MAX_BLOCKS {
                    limited = true;
                    break;
                }
                let end = starts.peek().copied().unwrap_or(s.len());
                blocks.push(
                    pem_block(&s[start..end])
                        .unwrap_or_else(|| json!({"title":"Unrecognized PEM block","fields":[]})),
                );
            }
            if blocks.is_empty() {
                for key in s.lines().filter_map(ssh_public) {
                    if blocks.len() == MAX_BLOCKS {
                        limited = true;
                        break;
                    }
                    blocks.push(key);
                }
            }
        } else if let Some(info) = der_block(bytes).or_else(|| openssh(bytes)) {
            blocks.push(info);
        }
    }
    json!({"blocks":blocks,"limited":limited,"binary":text.is_none()})
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn age_previews_identify_the_header_without_exposing_the_payload() {
        let binary = b"age-encryption.org/v1\n-> example\nprivate-marker\n\xff";
        let encoded = Base64::encode_string(binary);
        let armor = format!(
            "-----BEGIN AGE ENCRYPTED FILE-----\n{encoded}\n-----END AGE ENCRYPTED FILE-----\n"
        );
        for (bytes, is_binary) in [
            (armor.as_bytes(), false),
            (armor.replace('\n', "\r\n").as_bytes(), false),
            (binary.as_slice(), true),
        ] {
            let summary = parse(bytes);
            assert_eq!(summary["blocks"][0]["title"], "Encrypted with age");
            assert_eq!(summary["binary"], is_binary);
            assert!(!summary.to_string().contains("private-marker"));
            assert!(!summary.to_string().contains(&encoded));
        }
        let mut large = binary.to_vec();
        large.resize(LIMIT + 1, 0);
        assert_eq!(parse(&large), parse(binary));
        assert_eq!(
            parse(b"age-encryption.org/v1-example\n")["blocks"],
            json!([])
        );
        let fake =
            b"-----BEGIN AGE ENCRYPTED FILE-----\nbm90IGFnZQ==\n-----END AGE ENCRYPTED FILE-----\n";
        assert_ne!(parse(fake)["blocks"][0]["title"], "Encrypted with age");
    }

    #[test]
    fn bounded_summaries_do_not_echo_malformed_material() {
        let marker = "-----BEGIN PRIVATE KEY-----\nexample-private-content\n";
        let info = parse(marker.as_bytes());
        assert_eq!(info["blocks"][0]["title"], "Unrecognized PEM block");
        assert!(!info.to_string().contains("example-private-content"));
        let many = parse(marker.repeat(MAX_BLOCKS + 1).as_bytes());
        assert_eq!(many["blocks"].as_array().unwrap().len(), MAX_BLOCKS);
        assert_eq!(many["limited"], true);
        let oversized = parse(&vec![0; LIMIT + 1]);
        assert_eq!(
            oversized,
            json!({"blocks":[], "binary":true, "limited":true})
        );
    }

    #[test]
    fn incomplete_ssh_metadata_never_falls_back_to_key_bytes() {
        let info = parse(b"openssh-key-v1\0\xff\xff\xff\xffunparsed");
        assert_eq!(info["blocks"], json!([]));
        assert_eq!(parse(b"ssh-ed25519 AAAA unparsed")["blocks"], json!([]));
    }
}
