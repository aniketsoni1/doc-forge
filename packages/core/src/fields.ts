/**
 * Checking the few objects that come from outside: a request and a config file.
 *
 * A schema library did this before. It was half of the extension, for a dozen
 * fields, and had to be replaced whenever an advisory was published for it.
 */

/** One thing that is wrong, and where. */
export interface FieldIssue {
  /** The name of the field, or an empty string for the object itself. */
  path: string;
  message: string;
}

/** Says what is wrong with a value, or nothing when it is fine. */
export type FieldCheck = (value: unknown) => string | undefined;

export const oneOf =
  (...values: readonly string[]): FieldCheck =>
  (value) =>
    typeof value === 'string' && values.includes(value)
      ? undefined
      : `must be one of ${values.map((each) => `"${each}"`).join(', ')}`;

export const text: FieldCheck = (value) =>
  typeof value === 'string' ? undefined : 'must be a text';

export const filledText: FieldCheck = (value) =>
  typeof value === 'string' && value.trim() !== '' ? undefined : 'must not be empty';

export const yesOrNo: FieldCheck = (value) =>
  typeof value === 'boolean' ? undefined : 'must be true or false';

export const wholeNumberFrom =
  (least: number): FieldCheck =>
  (value) =>
    Number.isInteger(value) && (value as number) >= least
      ? undefined
      : `must be a whole number of at least ${least}`;

export const amount: FieldCheck = (value) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? undefined
    : 'must be a number of at least 0';

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** An object in which every value passes the same check. */
export const mapOf =
  (check: FieldCheck): FieldCheck =>
  (value) => {
    if (!isObject(value)) return 'must be an object';
    for (const [key, entry] of Object.entries(value)) {
      const problem = check(entry);
      if (problem) return `"${key}" ${problem}`;
    }
    return undefined;
  };

/** An object with exactly these fields, all of them required. */
export const recordOf =
  (fields: Readonly<Record<string, FieldCheck>>): FieldCheck =>
  (value) => {
    const [issue] = checkFields(value, fields, Object.keys(fields));
    return issue && `${issue.path ? `"${issue.path}" ` : ''}${issue.message}`;
  };

/**
 * Compare an object with the fields it may have. A field that does not exist is
 * reported, because it is nearly always a typing mistake.
 */
export function checkFields(
  input: unknown,
  fields: Readonly<Record<string, FieldCheck>>,
  required: readonly string[] = []
): FieldIssue[] {
  if (!isObject(input)) return [{ path: '', message: 'must be an object' }];
  const issues: FieldIssue[] = [];
  for (const name of required) {
    if (input[name] === undefined) issues.push({ path: name, message: 'is missing' });
  }
  for (const [name, value] of Object.entries(input)) {
    // Own fields only: "constructor" and "__proto__" are no settings.
    const check = Object.hasOwn(fields, name) ? fields[name] : undefined;
    if (!check) issues.push({ path: name, message: 'is not a known field' });
    else if (value !== undefined) {
      const message = check(value);
      if (message) issues.push({ path: name, message });
    }
  }
  return issues;
}
