// One place for counted nouns, so no page, CLI or MCP text says "1 packages".
// noun(1, "package") is "package"; count(3, "copy", "copies") is "3 copies".
export const noun = (n: number, one: string, many = `${one}s`): string => (n === 1 ? one : many);
export const count = (n: number, one: string, many?: string): string => `${n.toLocaleString("en")} ${noun(n, one, many)}`;
