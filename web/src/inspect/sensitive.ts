import type { Entry } from "../files";

// Shared by grid thumbnails and the full preview. Treat unknown or malformed
// key formats conservatively, even when the metadata parser can't read them.
export function protectedFile(item: Pick<Entry, "name" | "id">) {
  const name = item.name.toLowerCase();
  return (
    /\.(crt|cer|csr|pem|der|p7b|p7c|p7m|p10|p12|pfx|crl|ca-bundle|cert|key|pub|ppk|pkcs8|p8|pk8|pkcs12|jks|keystore|asc|gpg|pgp|kdbx|ovpn|jwk|jwks|age|ssh|kubeconfig)(\.|$)/.test(
      name,
    ) ||
    /^(id_(rsa|dsa|ecdsa|ed25519|ed448|xmss)(?:_sk)?|authorized_keys2?|known_hosts|identity|ssh_host_.*_key)(\.|$)/.test(
      name,
    ) ||
    /^(?:\.envrc|\.netrc|\.npmrc|\.pypirc|\.git-credentials|\.htpasswd|\.dockercfg)$/.test(
      name,
    ) ||
    /(?:^|\.)(?:env|credentials?|secrets?|passwords?|tokens?|private[-_]?key)(?:\.|$)/.test(
      name,
    ) ||
    /(^|\/)\.(ssh|gnupg)\/|(^|\/)\.(kube\/config|docker\/config\.json)$/i.test(
      item.id,
    )
  );
}

export function sensitiveText(text: string) {
  if (
    /-----BEGIN AGE ENCRYPTED FILE-----|^age-encryption\.org\/v1\n/m.test(text)
  )
    return true;
  return /-----BEGIN [^\r\n-]*(?:KEY|CERTIFICATE|CERTIFICATE REQUEST|PKCS7|PKCS12|PGP MESSAGE)|openssh-key-v1|PuTTY-User-Key-File-|(?:^|\s)(?:sk-)?(?:ssh-(?:rsa|dss|ed25519)|ecdsa-sha2-[\w-]+)(?:@openssh\.com)?\s+AAAA|(?:^|[\s"{',])(?:private[_-]?key|client[_-]?secret|(?:access[_-]?|refresh[_-]?)?token|api[_-]?key|aws_secret_access_key|password)["']?\s*[:=]\s*\S/i.test(
    text,
  );
}

export class ProtectedContent extends Error {}
