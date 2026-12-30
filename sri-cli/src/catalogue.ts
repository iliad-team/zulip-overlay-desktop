// Every change the app can make to a library, as the app's own code says
// it: the list is read out of `sriActionSchema` (app/common/sri.ts) when
// the tool is built, with each action's fields and what it is for. Nothing
// about an action is written down here, so a change to the app's actions
// is a change to this list.

import {z} from "zod";

import {type SriAction, sriActionSchema} from "../../app/common/sri.ts";

import {Fail} from "./service.ts";

// A JSON Schema, as far as the tool reads one.
export type Form = {
  type?: string | string[];
  properties?: Record<string, Form>;
  required?: string[];
  items?: Form;
  anyOf?: Form[];
  oneOf?: Form[];
  enum?: unknown[];
  const?: unknown;
  format?: string;
  description?: string;
  default?: unknown;
  maxLength?: number;
  minLength?: number;
  maxItems?: number;
  minimum?: number;
  maximum?: number;
  pattern?: string;
};

export type ActionInfo = {
  type: string;
  description: string;
  fields: Array<{
    name: string;
    required: boolean;
    form: Form;
    description: string;
  }>;
  form: Form;
};

let listed: ActionInfo[] | undefined;

export function actions(): ActionInfo[] {
  listed ??= sriActionSchema.options.map((option) => {
    const form = z.toJSONSchema(option, {
      io: "input",
      unrepresentable: "any",
    }) as Form;
    const {$schema: _, ...rest} = form as Form & {$schema?: string};
    const required = new Set(rest.required ?? []);
    return {
      type: String(rest.properties?.type?.const ?? ""),
      description: rest.description ?? "",
      fields: Object.entries(rest.properties ?? {})
        .filter(([name]) => name !== "type")
        .map(([name, field]) => ({
          name,
          required: required.has(name),
          form: field,
          description: field.description ?? "",
        })),
      form: rest,
    };
  });
  return listed;
}

export function actionNamed(type: string): ActionInfo | undefined {
  return actions().find((one) => one.type === type);
}

// The alternatives of a form that may be one of several, without "null".
function choices(form: Form): {of: Form[]; nullable: boolean} {
  const all = form.anyOf ?? form.oneOf;
  if (all) {
    return {
      of: all.filter((one) => one.type !== "null"),
      nullable: all.some((one) => one.type === "null"),
    };
  }

  if (Array.isArray(form.type)) {
    return {
      of: form.type
        .filter((one) => one !== "null")
        .map((type) => ({...form, type})),
      nullable: form.type.includes("null"),
    };
  }

  return {of: [form], nullable: form.type === "null"};
}

export const isId = (form: Form): boolean =>
  choices(form).of.some(
    (one) => one.type === "string" && one.format === "uuid",
  );

// What goes in a field, in a few words.
export function formWords(form: Form): string {
  const {of, nullable} = choices(form);
  const words = of.map((one): string => {
    if (one.const !== undefined) {
      return JSON.stringify(one.const);
    }

    if (one.enum) {
      return one.enum.map((value) => JSON.stringify(value)).join(" | ");
    }

    switch (one.type) {
      case "string": {
        if (one.format === "uuid") {
          return "id";
        }

        // The forms the app uses for a day, a time of day and an address.
        if (one.pattern?.startsWith(String.raw`^\d{4}-\d{2}-\d{2}`)) {
          return "day (YYYY-MM-DD)";
        }

        if (one.pattern?.includes(String.raw`[01]\d|2[0-3]`)) {
          return "time (HH:MM, 24 hours)";
        }

        if (one.format === "email") {
          return "email address";
        }

        const limits = [
          one.format,
          one.pattern === undefined ? undefined : `like ${one.pattern}`,
          one.minLength ? `at least ${one.minLength}` : undefined,
          one.maxLength === undefined
            ? undefined
            : `at most ${one.maxLength} characters`,
        ].filter(Boolean);
        return `text${limits.length > 0 ? ` (${limits.join(", ")})` : ""}`;
      }

      case "integer":
      case "number": {
        const limits = [
          one.minimum === undefined ? undefined : `from ${one.minimum}`,
          one.maximum === undefined ? undefined : `to ${one.maximum}`,
        ].filter(Boolean);
        return `${one.type === "integer" ? "whole number" : "number"}${
          limits.length > 0 ? ` (${limits.join(" ")})` : ""
        }`;
      }

      case "boolean": {
        return "true | false";
      }

      case "array": {
        return `list${one.maxItems === undefined ? "" : ` (at most ${one.maxItems})`} of ${formWords(one.items ?? {})}`;
      }

      case "object": {
        const required = new Set(one.required ?? []);
        return `{${Object.entries(one.properties ?? {})
          .map(
            ([name, field]) =>
              `${name}${required.has(name) ? "" : "?"}: ${formWords(field)}`,
          )
          .join(", ")}}`;
      }

      default: {
        return "anything";
      }
    }
  });
  return [...new Set(words), ...(nullable ? ["null"] : [])].join(" | ");
}

// What a field is when it holds nothing, if it may: null, or an empty
// text. Undefined for a field that has to be said.
export function blankOf(form: Form): {value: null | ""} | undefined {
  const {of, nullable} = choices(form);
  if (nullable) {
    return {value: null};
  }

  return of.some(
    (one) =>
      one.const === "" ||
      (one.type === "string" &&
        !one.minLength &&
        one.format === undefined &&
        one.pattern === undefined &&
        one.enum === undefined),
  )
    ? {value: ""}
    : undefined;
}

// An action as lines for a reader: what it is for, then each field.
// `written` are the fields the tool writes itself, each with why: they are
// shown as that, not as something to say.
export function actionWords(
  info: ActionInfo,
  written: Record<string, string> = {},
): string[] {
  const lines = [info.type, `  ${info.description}`];
  for (const field of info.fields) {
    if (field.name in written) {
      lines.push(`  ${field.name}: ${written[field.name]}`);
      continue;
    }

    const fallback =
      field.form.default === undefined
        ? ""
        : `, ${JSON.stringify(field.form.default)} if left out`;
    lines.push(
      `  --${field.name}${field.required ? "" : " (may be left out)"}: ${formWords(field.form)}${fallback}`,
    );
    if (field.description !== "") {
      lines.push(`      ${field.description}`);
    }
  }

  return lines;
}

// ------------------------------------------------------ what was typed

const camel = (name: string): string =>
  name.replaceAll(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());

// A value typed at the command line, as what the field takes.
function typed(text: string, form: Form, name: string): unknown {
  const {of, nullable} = choices(form);
  if (nullable && (text === "null" || text === "none")) {
    return null;
  }

  const kinds = new Set(of.map((one) => one.type));
  if (kinds.has("boolean") && /^(?:true|false|yes|no)$/.test(text)) {
    return text === "true" || text === "yes";
  }

  if (
    (kinds.has("integer") || kinds.has("number")) &&
    text.trim() !== "" &&
    Number.isFinite(Number(text))
  ) {
    return Number(text);
  }

  if (kinds.has("array") || kinds.has("object")) {
    try {
      return JSON.parse(text) as unknown;
    } catch (error) {
      const list = of.find((one) => one.type === "array");
      if (
        list &&
        choices(list.items ?? {}).of.every((one) => one.type === "string")
      ) {
        // A list of plain words may be said with commas.
        return text
          .split(",")
          .map((one) => one.trim())
          .filter(Boolean);
      }

      throw new Fail(
        `--${name} takes JSON (${formWords(form)}), and this is not JSON: ${error instanceof Error ? error.message : ""}`,
      );
    }
  }

  return text;
}

// The words after "sri act TYPE" as the action they say. `--field value`
// for each field ("--field" alone for true; "@FILE" or "-" as a value for
// the text of a file or of standard input); `--json JSON` and `--file
// FILE` for the whole action or a part of it as JSON, which the fields
// said singly are laid over.
export function typedAction(
  info: ActionInfo,
  words: string[],
  readFile: (name: string) => string,
): Record<string, unknown> {
  let action: Record<string, unknown> = {};
  const single: Record<string, unknown> = {};
  const known = new Map(info.fields.map((field) => [field.name, field]));
  for (let at = 0; at < words.length; at++) {
    const word = words[at]!;
    if (!word.startsWith("--")) {
      throw new Fail(
        `${JSON.stringify(word)} is not a field: each is said as --field value.`,
        `sri actions ${info.type} lists the fields.`,
      );
    }

    const [flag, inline] = word.slice(2).split(/=(.*)/s) as [
      string,
      string | undefined,
    ];
    const name = camel(flag);
    if (name === "json" || name === "file") {
      const text = inline ?? words[++at];
      if (text === undefined) {
        throw new Fail(
          `--${name} needs ${name === "json" ? "JSON" : "a file"}.`,
        );
      }

      let read: unknown;
      try {
        read = JSON.parse(name === "json" ? text : readFile(text));
      } catch (error) {
        throw new Fail(
          `${name === "json" ? "What --json was given" : text} is not JSON: ${error instanceof Error ? error.message : ""}`,
        );
      }

      if (read === null || typeof read !== "object" || Array.isArray(read)) {
        throw new Fail(`--${name} takes a JSON object: the action's fields.`);
      }

      action = {...action, ...(read as Record<string, unknown>)};
      continue;
    }

    const field = known.get(name);
    if (!field) {
      throw new Fail(
        `${info.type} has no field ${JSON.stringify(name)}.`,
        `It has: ${[...known.keys()].join(", ") || "none"}. (sri actions ${info.type})`,
      );
    }

    const next = words[at + 1];
    let text = inline;
    if (text === undefined && next !== undefined && !/^--[a-zA-Z]/.test(next)) {
      text = next;
      at++;
    }

    if (text === undefined) {
      if (!choices(field.form).of.some((one) => one.type === "boolean")) {
        throw new Fail(`--${name} needs a value: ${formWords(field.form)}.`);
      }

      single[name] = true;
      continue;
    }

    if (text === "-" || (text.startsWith("@") && text.length > 1)) {
      text = readFile(text === "-" ? "-" : text.slice(1));
    }

    single[name] = typed(text, field.form, name);
  }

  return {...action, ...single, type: info.type};
}

// Walks what was typed beside its form and hands every value that stands
// where an id belongs to `resolve`, which says the id that is meant.
export function withIds(
  value: unknown,
  form: Form,
  resolve: (said: string, field: string) => string,
  field = "",
): unknown {
  if (typeof value === "string") {
    return isId(form) ? resolve(value, field) : value;
  }

  if (Array.isArray(value)) {
    const list = choices(form).of.find((one) => one.type === "array");
    return list?.items
      ? value.map((one: unknown) => withIds(one, list.items!, resolve, field))
      : value;
  }

  if (value !== null && typeof value === "object") {
    const shape = choices(form).of.find((one) => one.type === "object");
    return Object.fromEntries(
      Object.entries(value).map(([key, inner]) => [
        key,
        shape?.properties?.[key]
          ? withIds(inner, shape.properties[key], resolve, key)
          : inner,
      ]),
    );
  }

  return value;
}

// The action, checked by the app's own form. What is wrong is said field by
// field.
export function checked(action: Record<string, unknown>): SriAction {
  const read = sriActionSchema.safeParse(action);
  if (read.success) {
    return read.data;
  }

  const info = actionNamed(String(action.type));
  throw new Fail(`That is not what ${String(action.type)} takes:`, [
    ...read.error.issues.map((issue) => {
      const field = info?.fields.find((one) => one.name === issue.path[0]);
      // A field of its own is said as the list of actions says it.
      return `  ${issue.path.length > 0 ? `${issue.path.join(".")}: ` : ""}${
        field && issue.path.length === 1
          ? `${action[field.name] === undefined ? "it is needed, and " : ""}it takes ${formWords(field.form)}`
          : issue.message
      }`;
    }),
    `sri actions ${String(action.type)} lists the fields.`,
  ]);
}
