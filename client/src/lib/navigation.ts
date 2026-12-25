export function isCurrentPath(location: string, href: string) {
  const path = location.split("?")[0] || "/";
  return path === href || (href !== "/" && path.startsWith(href + "/"));
}

export function activeDestination(location: string) {
  if (["/bets", "/best-bets", "/picks", "/lotto", "/linemate", "/conviction"].some(h => isCurrentPath(location, h))) return "/best-bets";
  return ["/", "/brain", "/scores", "/line-movement"].find(h => isCurrentPath(location, h)) ?? "more";
}
