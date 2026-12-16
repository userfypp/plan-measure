import { parse } from "postcss";

// Vite resolves these from its project root, even if a test is moved to another directory.
const sources = import.meta.glob<string>("/src/**/*.css", {
  query: "?raw",
  import: "default",
  eager: true,
});

function compact(value: string) {
  return value.trim().replace(/\s+/g, " ").replaceAll("( ", "(").replaceAll(" )", ")");
}

type Declaration = { prop: string; value: string; important: boolean };
type Rule = { selectors: string[]; context: string; declarations: Declaration[] };

export function parseStylesheet(source: string, file: string) {
  const root = parse(source, { from: file });
  const rules: Rule[] = [];
  const atRules: string[] = [];
  root.walkAtRules(({ name, params }) => {
    atRules.push("@" + name + " " + compact(params));
  });
  root.walkRules((node) => {
    const declarations: Declaration[] = [];
    for (const child of node.nodes) {
      if (child.type === "decl")
        declarations.push({
          prop: child.prop,
          value: compact(child.value),
          important: !!child.important,
        });
    }
    const ancestors: string[] = [];
    for (let parent = node.parent; parent?.type === "atrule"; parent = parent.parent) {
      ancestors.unshift("@" + parent.name + " " + compact(parent.params));
    }
    rules.push({
      selectors: node.selectors.map(compact),
      context: ancestors.join(" "),
      declarations,
    });
  });
  const declarations = rules.flatMap((rule) => rule.declarations);
  return {
    file,
    rules,
    atRules,
    declarations,
    selectors: rules.flatMap((rule) => rule.selectors),
    values(prop: string) {
      return declarations.filter((d) => d.prop === prop).map((d) => d.value);
    },
    // Merge repeated rules for this exact selector and context, not unrelated media overrides.
    rule(selector: string, context = ""): Record<string, string> {
      const found = rules.filter(
        (rule) => rule.context === context && rule.selectors.includes(selector),
      );
      if (!found.length) throw new Error(file + ": missing " + context + " " + selector);
      return Object.fromEntries(
        found.flatMap((rule) => rule.declarations.map((d) => [d.prop, d.value])),
      );
    },
  };
}

const cache = new Map<string, ReturnType<typeof parseStylesheet>>();
export function stylesheet(name: string) {
  const matches = Object.keys(sources).filter((file) => file === name || file.endsWith("/" + name));
  if (matches.length !== 1)
    throw new Error("Expected one stylesheet named " + name + ", got " + matches.length);
  const file = matches[0]!;
  if (!cache.has(file)) cache.set(file, parseStylesheet(sources[file]!, file));
  return cache.get(file)!;
}

export function allStylesheets() {
  return Object.keys(sources).map(stylesheet);
}

export function layer(sheet: ReturnType<typeof stylesheet>, selector: string) {
  const value = sheet.rule(selector)["z-index"];
  if (!value?.startsWith("var(--z-") || !value.endsWith(")"))
    throw new Error("Missing layer token for " + selector);
  const token = value.slice(4, -1);
  const z = Number(stylesheet("tokens.css").rule(":root")[token]);
  if (!Number.isFinite(z)) throw new Error("Undefined layer: " + token);
  return z;
}
