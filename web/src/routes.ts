const views = ["recent", "starred", "trash"];

export function routePath(where: string) {
  if (where === "home") return "/";
  if (where === "@transfers") return "/transfers";
  if (views.includes(where)) return "/" + where;
  return "/browse/" + where.split("/").map(encodeURIComponent).join("/");
}
export function currentRoute() {
  const path = location.pathname.slice(1);
  if (path === "transfers") return "@transfers";
  if (views.includes(path)) return path;
  if (path.startsWith("browse/")) {
    try {
      const parts = path.slice(7).split("/").map(decodeURIComponent);
      if (parts.every((p) => p && !p.includes("/") && p !== "." && p !== ".."))
        return parts.join("/");
    } catch {
      /* Invalid percent encoding. */
    }
  }
  return "home";
}
