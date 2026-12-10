import { describe, expect, it } from "vitest";
import { writeClause } from "../src/core/readonly";

describe("console write guard", () => {
  it("refuses writing clauses", () => {
    expect(writeClause("MATCH (n) DETACH DELETE n")).toBe("DELETE");
    expect(writeClause("match (p:Package) set p.name = 'x'")).toBe("SET");
    expect(writeClause("CREATE (:Package {name: 'evil'})")).toBe("CREATE");
    expect(writeClause("DROP INDEX package_names")).toBe("DROP");
    expect(writeClause("MATCH (n) CALL (n) { DELETE n } IN TRANSACTIONS")).toBe("DELETE");
    // A comment marker inside a string must not hide the rest of the line.
    expect(writeClause("WITH '//' AS s MATCH (n) DETACH DELETE n")).toBe("DELETE");
    expect(writeClause("WITH '/*' AS s MATCH (n) DETACH DELETE n RETURN '*/'")).toBe("DELETE");
    expect(writeClause("WITH \"it's\" AS s MATCH (n) SET n.x = 1")).toBe("SET");
  });

  it("lets reads through, even when strings or comments contain the words", () => {
    expect(writeClause("MATCH (p:Package) RETURN p.name, p.offset")).toBeNull();
    expect(writeClause("MATCH (p:Package {name: 'create-react-app'}) RETURN p")).toBeNull();
    expect(writeClause("// delete nothing\nMATCH (n) RETURN count(n)")).toBeNull();
    expect(writeClause("MATCH (p) WHERE p.license = \"SET\" RETURN p")).toBeNull();
    expect(writeClause("PROFILE MATCH (n) RETURN n LIMIT 1")).toBeNull();
    expect(writeClause("MATCH (p:Package) RETURN p.name AS set, p.delete")).toBeNull();
    expect(writeClause("/* it's fine */ MATCH (n) RETURN 'x // y' AS s")).toBeNull();
  });
});
