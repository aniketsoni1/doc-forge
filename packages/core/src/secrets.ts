/**
 * Finds credentials in a text: to ask before the text goes to an AI, and to take
 * them out of messages and the log.
 *
 * A credential has many forms: `name=value`, JSON inside JSON, a flag of a
 * command, an address, a YAML block, a key over thirty lines. This file recognises
 *   1. what a credential is called (NAME) and reads the value that belongs to it,
 *      also when it is on the next line,
 *   2. what the tokens of well-known services look like,
 *   3. places where commands and addresses carry a password.
 *
 * It is a safety net and not a guarantee: a password without a name and without a
 * known form cannot be told from any other word.
 *
 * Every step takes time in proportion to the length of the text, because it runs
 * in the editor on texts of any size. The same code, with other words for the
 * placeholder, is in Pipeline Failure Agent.
 */

export type SecretKind =
  | 'API key'
  | 'access token'
  | 'private key'
  | 'cloud access key'
  | 'password in a connection string'
  | 'password or secret value';

export interface Secret {
  kind: SecretKind;
  value: string;
}

const PLACEHOLDER = '[redacted]';
const NAMED: SecretKind = 'password or secret value';

/* ------------------------------------------------------------ names ---- */

/** What secrets are called. Anything may stand before it: SNOWFLAKE_PASSWORD, dbPassword, s3a.secret.key. */
const NAME =
  '(?:pass(?:words?|wd|phrase|code)|[_.-]pass|pwd|pswd|pw|' +
  'secret(?:[ _.-]?access)?(?:[ _.-]?(?:key|id|value|string|text))?|' +
  'token|credentials?|_auth|otp|' +
  // "key" alone says nothing: primary_key and partition_key are data.
  '(?:api|access|account|auth|private|master|encryption|storage|shared|signing|session|sas|admin|root|consumer|' +
  'functions?|host|service|subscription|licen[cs]e)[ _.-]?key' +
  ')(?:[_-]?(?:hash|contents?|value|base64|b64|plain(?:text)?))?(?:[_-]?\\d{1,3})?';

/** The settings of Hadoop for Azure put the name of the account behind the word "key". */
const TAIL = '(?:\\.[\\w-]+\\.(?:dfs|blob)\\.[\\w.-]+)?';

const WHOLE_NAME = new RegExp(`^(?:[\\w.-]*?)${NAME}$`, 'i');

/** Is this the name of a secret? For parameters and settings that come as name and value. */
export function isSecretName(name: string): boolean {
  return WHOLE_NAME.test(name);
}

/** A quote in a program, in JSON inside JSON, in HTML, and in an address. */
const QUOTE = '\\\\*["\'`]|&quot;|&#3[49];|&apos;|%2[27]';
const HEADERS = '(?:proxy-)?authorization|(?:set-)?cookie';

/** `name = value` in shell, INI, JSON, YAML, Python, Ruby and Terraform. Ends where the value begins. */
const ASSIGNMENT = new RegExp(
  `(?<![\\w.-])([\\w.-]*?${NAME}|${HEADERS})${TAIL}(?:${QUOTE})?\\s*(?::=|=>|->|==|[:=]|%3[AD])\\s*`,
  'gi',
);
/** Short names that mean something else in small letters or with a colon: file_pat, "pass: 12". */
const SHORT_ASSIGNMENT = /(?<![\w.-])((?:[A-Z][A-Z0-9_]*_)?PAT|(?<=[?&])pat|[Pp]ass)\s*=\s*/g;

/** `--password value`. Not `--password-file`, which names a file. */
const FLAG = new RegExp(`(?<![\\w-])--?[\\w-]*?${NAME}(?=\\s|$)\\s*`, 'gi');

/** Headers whose whole value is the secret. */
const HEADER = /^(?:proxy-)?authorization$|cookie$/i;

/* ----------------------------------------------------------- values ---- */

interface Value {
  start: number;
  end: number;
  quoted: boolean;
  /** The function around a quoted value: SecretStr('...'), os.getenv('...'). */
  call?: string;
  /** The closing quote is missing on this line. */
  open?: { quote: string; escapes: number };
}

const OPENING = /(?:([A-Za-z_][\w.]{0,60})[([]|[bruf]{1,2}(?=["']))?(\\*)("{3}|'{3}|["'`]|&quot;|&#3[49];|&apos;|%2[27])/iy;
/** Goes on behind a comma or a semicolon, unless another `name=` or the end follows. */
const WORD = /[^\s"'`,;&})\]>]+(?:[,;&})\]>](?!\s|$|["']?[\w.-]+["']?\s*[=:])[^\s"'`,;&})\]>]*)*/y;
const BRACKET: Record<string, string> = { '{': '}', '[': ']' };
const SCHEME = /(?:bearer|basic|digest|token|negotiate|apikey|aws4-hmac-sha256)\s+(?=[^\s\\])/iy;
const TO_QUOTE_OR_END = /[^"'`]+/y;

/** Read the value that starts at a position. */
function readValue(line: string, at: number, name = ''): Value | undefined {
  OPENING.lastIndex = at;
  const opening = OPENING.exec(line);
  if (opening) {
    const call = opening[1];
    const escapes = opening[2]!.length;
    const quote = opening[3]!;
    const start = OPENING.lastIndex;
    for (let from = start; ; ) {
      const found = line.indexOf(quote, from);
      if (found < 0) return { start, end: line.length, quoted: true, call, open: { quote, escapes } };
      let before = 0;
      while (before <= escapes + 8 && line[found - 1 - before] === '\\') before += 1;
      // As many backslashes as at the start close the text. More of them mean a
      // quote inside it; fewer mean that the text around it ends here.
      if (before <= escapes) return { start, end: found - before, quoted: true, call };
      from = found + quote.length;
    }
  }
  // A list or an object: "passwords": ["a", "b"]. Not a template: {{ var }}
  const closing = BRACKET[line[at]!];
  if (closing && line[at + 1] !== '{' && !line.startsWith(PLACEHOLDER, at)) {
    let depth = 0;
    for (let i = at; i < Math.min(line.length, at + 20_000); i += 1) {
      if (line[i] === line[at]) depth += 1;
      else if (line[i] === closing && (depth -= 1) === 0) return { start: at + 1, end: i, quoted: true };
    }
  }
  if (HEADER.test(name)) {
    TO_QUOTE_OR_END.lastIndex = at;
    return TO_QUOTE_OR_END.test(line) ? { start: at, end: TO_QUOTE_OR_END.lastIndex, quoted: false } : undefined;
  }
  SCHEME.lastIndex = at;
  const start = SCHEME.test(line) ? SCHEME.lastIndex : at;
  WORD.lastIndex = start;
  return WORD.test(line) ? { start, end: WORD.lastIndex, quoted: false } : undefined;
}

/** Words that describe a secret, and types from the schema of a table. */
const DESCRIPTION =
  /^(?:required|missing|invalid|incorrect|wrong|bad|expired|revoked|rejected|denied|refused|empty|blank|null|none|nil|true|false|undefined|unset|unknown|not|no|yes|ok|is|was|has|must|may|cannot|can't|could|should|does|did|will|failed|failure|error|authentication|authorization|signature|verification|validation|found|provided|supplied|specified|changed|rotated|reset|loaded|started|finished|completed|done|skipped|running|pending|succeeded|passed|enabled|disabled|available|unavailable|allowed|valid|active|stored|saved|refreshed|using|from|for|and|or|with|in|at|to|the|a|an|this|that|your|type|optional|sensitive|hidden|masked|redacted|removed|str|string|text|varchar|char|int|integer|bigint|long|number|numeric|decimal|double|float|bool|boolean|binary|bytes|date|timestamp|variant|object|array|struct|map|list|dict|union|any|secretstr)\b[.,:;!?]?(?:[(<[].*)?$/i;

/** A reference to a value, not the value: ${DB_PASSWORD}, $TOKEN, {{ var }}, %s, ****. */
const REFERENCE = /^(?:\$\{|\$\(|\$[A-Za-z_]|\{\{|%\(?\w*\)?s$|\*{3,}|[xX]{4,}$|<[\w -]+>?$|\[redacted|\?$)/;
/** SNOWFLAKE_PASSWORD as a value is the name of a missing secret. */
const NAME_OF_A_VARIABLE = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/;
const PATH = /^(?:~|\.{0,2}\/|[A-Za-z]:\\)|\.(?:json|ya?ml|pem|p8|key|env|ini|toml)$/;
/** Names of errors look like names of secrets: "InvalidToken: Bad Request". */
const ERROR_NAME = /(?:invalid|expired|missing|unexpected|bad|unauthorized|revoked|malformed|unsupported|unknown|unrecognized)[\w.-]*$/i;
/** A parser speaks of tokens as well: "Unexpected token: FROM". */
const PARSER = /(?:unexpected|unrecognized|illegal|expected|expecting|extraneous|mismatched|near|next|last|previous|current|parse|parser|syntax|lexer)\W*$/i;

/** Lines of a program in a stack trace: token = client.fetch(...), password = os.getenv('DB_PASSWORD') */
const EXPRESSION = /^(?:new$|await$|[A-Za-z_$][\w$]*(?:\.[\w$]+)*[([])/;
const LOOKS_UP = /(?:env|environ|get\w*|read\w*|load\w*|fetch\w*|open|conf|config|require|import|path)$/i;

/** Would masking this hide information instead of a secret? */
function isHarmless(line: string, nameAt: number, name: string, value: Value): boolean {
  const text = line.slice(value.start, value.end);
  if (text.trim() === '' || REFERENCE.test(text)) return true;
  if (DESCRIPTION.test(value.quoted ? text : text.split(/\s/, 1)[0]!)) {
    // "password": "changed" may be a password. "password": "null" is not.
    return !value.quoted || /^(?:null|none|undefined|true|false|string|str)$/i.test(text);
  }
  if (value.quoted) return value.call !== undefined && LOOKS_UP.test(value.call);
  if (NAME_OF_A_VARIABLE.test(text)) return true;
  // Settings have no blank before the equals sign, programs do.
  if (EXPRESSION.test(text) && /\s=\s*$/.test(line.slice(Math.max(0, value.start - 12), value.start))) return true;
  if (/credentials?$/i.test(name) && PATH.test(text)) return true;
  if (ERROR_NAME.test(name.replace(/token|secret|key|credentials?$/i, '')) && /^\s+\S/.test(line.slice(value.end, value.end + 40))) return true;
  if (/^(?:token|pass)$/i.test(name)) {
    if (/^\d{1,5}$/.test(text)) return true;
    if (PARSER.test(line.slice(Math.max(0, nameAt - 40), nameAt)) && !/^(?=.*\d)[\w-]{16,}$/.test(text)) return true;
  }
  return false;
}

/* ------------------------------------------- one line, step by step ---- */

/** Why the next line may contain a value. */
type Reason =
  | 'continued' // the line ends with a backslash
  | 'next' // the name is the last thing on the line
  | 'block' // YAML: "password: |", or a list
  | 'named'; // Kubernetes: "name: DB_PASSWORD", and "value: ..." below

interface Work {
  found: Secret[];
  /** Set when a name is found at the end of the line and its value is not. */
  waits?: Reason;
  open?: { quote: string; escapes: number };
}

/** Replace ranges of a text. The ranges are in order and do not overlap. */
class Edits {
  private readonly parts: string[] = [];
  private at = 0;
  constructor(private readonly line: string) {}
  replace(start: number, end: number, by: string): void {
    this.parts.push(this.line.slice(this.at, start), by);
    this.at = end;
  }
  done(): string {
    return this.parts.length === 0 ? this.line : this.parts.join('') + this.line.slice(this.at);
  }
}

/** What stands behind a name at the end of a line: nothing, a scheme, a YAML mark or bracket, or a backslash. */
const NOTHING_LEFT = /^\s*(?:\\*["'`])?\s*(?:(?:bearer|basic|digest|token)\s*)?([|>][+-]?\d*|[[{])?\s*(\\)?\s*$/i;
/** Terraform shows the old value and the new one. */
const ARROW = /["'`]?\s*->\s*/y;

function maskNamed(line: string, names: RegExp, work: Work): string {
  const edits = new Edits(line);
  names.lastIndex = 0;
  for (let found = names.exec(line); found; found = names.exec(line)) {
    const at = found.index + found[0].length;
    const name = found[1] ?? '';
    const rest = line.length - at < 40 ? NOTHING_LEFT.exec(line.slice(at)) : null;
    if (rest) {
      work.waits = rest[2] ? 'continued' : rest[1] === '{' ? 'named' : rest[1] ? 'block' : 'next';
      break;
    }
    let value = readValue(line, at, name);
    names.lastIndex = Math.max(at, found.index + 1);
    while (value && !(names === FLAG && line[value.start] === '-') && !isHarmless(line, found.index, name, value)) {
      edits.replace(value.start, value.end, PLACEHOLDER);
      work.found.push({ kind: NAMED, value: line.slice(value.start, value.end) });
      names.lastIndex = value.end;
      if (value.open) {
        work.open = value.open;
        return edits.done();
      }
      ARROW.lastIndex = value.end;
      value = ARROW.test(line) ? readValue(line, ARROW.lastIndex, name) : undefined;
    }
  }
  return edits.done();
}

/** Names of headers count here as well. */
const ANY_NAME = `(?:[\\w.-]*?${NAME}|${HEADERS})`;

/** Places that carry a password without `name = value`. The value begins where a match ends. */
const PLACES: RegExp[] = [
  // SQL: IDENTIFIED BY '...', PASSWORD '...'
  /\b(?:identified\s+(?:with\s+[\w"']+\s+)?by|password|passphrase)\s+(?=["'])/gi,
  // Python: ('password', '...')
  new RegExp(`\\(\\s*(["'])${ANY_NAME}\\1\\s*,\\s*(?=["'])`, 'gi'),
  // XML: <password>...</password> and name="password" value="..."
  new RegExp(`<(?:\\w+:)?${ANY_NAME}(?:\\s[^<>]{0,200})?>(?=[^<\\s][^<]{0,4096}<\\/)`, 'gi'),
  new RegExp(`\\b(?:name|key|id)\\s*=\\s*(["'])${ANY_NAME}\\1\\s+value\\s*=\\s*(?=["'])`, 'gi'),
  // Kubernetes and AWS: {"name": "DB_PASSWORD", "value": "..."}
  new RegExp(`(["'])(?:name|key)\\1\\s*:\\s*(["'])${ANY_NAME}\\2\\s*,\\s*(["'])(?:value|default)\\3\\s*:\\s*`, 'gi'),
  // A table with two columns: | password | ... |
  new RegExp(`^(?:[^|]*\\|)?\\s*${ANY_NAME}\\s*\\|\\s*(?=[^|]+\\|?$)`, 'gi'),
  // Docker: {"auth": "dXNlcjpwYXNz..."}
  /["']auth["']\s*:\s*(?=["'][A-Za-z0-9+/]{12,}=*["'])/gi,
  // aws configure set aws_secret_access_key ..., setx DB_PASSWORD ...
  new RegExp(`\\b(?:configure\\s+set|setx)\\s+${ANY_NAME}\\s+(?=[^\\s=])`, 'gi'),
  // Programs
  /\bsqlplus\b[^\n]{0,200}?\s[\w$#]+\/(?=[^\s@/]+(?:@|\s|$))/gi,
  /\bjdbc:oracle:\w+:[\w$#]+\/(?=[^\s@/]+@)/gi,
  /\bcurl\b[^\n]{0,500}?\s(?:-u|--user)[\s=]*["']?[^\s:"']*:(?=[^\s"'])/gi,
  /\bmysql\w*\b[^\n]{0,500}?\s-p(?=[^\s-])/gi,
  /\b(?:sqlcmd|bcp|isql)\b[^\n]{0,500}?\s-P\s*(?=[^\s-])/g,
  /\b(?:az|docker|podman|nerdctl|helm|oc)\s(?:[\w-]{1,30}\s){0,2}login\b[^\n]{0,300}?\s-p[\s=]*(?=[^\s-])/g,
  /\bsshpass\s+-p\s*(?=\S)/g,
  /\bredis-cli\b[^\n]{0,300}?\s-a\s+(?=[^\s-])/g,
  /\s-pass(?:in|out)?\s+pass:(?=\S)/g,
  /\blogin\s+\S{1,200}\s+password\s+(?=\S)/gi, // .netrc
  /\bConvertTo-SecureString\s+(?:-String\s+)?(?=["'])/gi,
  // A sentence: the new password is "...", using token "..."
  /\b(?:password|passphrase|passcode|secret|token|api[ _-]?key)\s+(?:is|was|set to|changed to|reset to)\s*:?\s+(?=["']|\S*[\d!@#$%^&*])/gi,
  /\b(?:password|passphrase|passcode|secret|token|key)\s+(?=(["'])(?=[^"'\s]{0,200}\d)[\w.~+/=-]{16,}\1)/gi,
];

const XML_TEXT = /[^<]+/y;
const UP_TO_AT = /[^\s@"']+/y;

function maskPlaces(input: string, work: Work): string {
  let line = input;
  for (const place of PLACES) {
    place.lastIndex = 0;
    if (!place.test(line)) continue;
    place.lastIndex = 0;
    const edits = new Edits(line);
    for (let found = place.exec(line); found; found = place.exec(line)) {
      const at = found.index + found[0].length;
      let value: Value | undefined;
      if (found[0].endsWith('>')) {
        XML_TEXT.lastIndex = at;
        if (XML_TEXT.test(line)) value = { start: at, end: XML_TEXT.lastIndex, quoted: false };
      } else if (found[0].endsWith('/')) {
        UP_TO_AT.lastIndex = at;
        if (UP_TO_AT.test(line)) value = { start: at, end: UP_TO_AT.lastIndex, quoted: false };
      } else {
        value = readValue(line, at);
      }
      if (!value || isHarmless(line, found.index, '', value)) {
        place.lastIndex = Math.max(at, found.index + 1);
        continue;
      }
      edits.replace(value.start, value.end, PLACEHOLDER);
      work.found.push({ kind: NAMED, value: line.slice(value.start, value.end) });
      place.lastIndex = Math.max(value.end, found.index + 1);
    }
    line = edits.done();
  }
  return line;
}

/** Address with a user and a password: scheme://user:password@host. The host stays. */
function maskAddresses(line: string, work: Work): string {
  if (!line.includes('://') || !line.includes('@')) return line;
  const edits = new Edits(line);
  for (let from = line.indexOf('://'); from >= 0; ) {
    const start = from + 3;
    const next = line.indexOf('://', start);
    const limit = next < 0 ? line.length : next;
    // Up to a blank, a quote or the parameters. A password may contain @ and /.
    let end = start;
    let at = -1;
    while (end < limit && !/[\s"'`<>?#]/.test(line[end]!)) {
      if (line[end] === '@') at = end;
      end += 1;
    }
    if (at > 0) {
      const who = line.slice(start, at);
      const colon = who.indexOf(':');
      const slash = who.indexOf('/');
      const port = /^\d{1,5}(?:\/|$)/.test(who.slice(colon + 1)) && slash > 0;
      if (colon >= 0 && (slash < 0 || colon < slash) && !port) {
        // The name of the user and the host say which connection it is.
        edits.replace(start + colon + 1, at, PLACEHOLDER);
        work.found.push({ kind: 'password in a connection string', value: who.slice(colon + 1) });
      } else if (colon < 0 && slash < 0 && (who.length >= 16 || /^(?=.*\d)(?=.*[A-Za-z])[\w-]{12,}$/.test(who))) {
        edits.replace(start, at, PLACEHOLDER);
        work.found.push({ kind: 'password in a connection string', value: who });
      }
    }
    from = next;
  }
  return edits.done();
}

/** Tokens that can be recognised by their form. No expression may start inside a word. */
const KNOWN: ReadonlyArray<{ kind: SecretKind; re: RegExp }> = [
  { kind: 'cloud access key', re: /(?<![\w-])(?:AKIA|ASIA)[0-9A-Z]{16}(?!\w)/g },
  // JSON Web Token, also when the signature is cut off
  { kind: 'access token', re: /(?<![\w-])eyJ[\w-]{10,}\.[\w-]{10,}(?:\.[\w-]*)?/g },
  {
    kind: 'access token',
    re: /(?<![\w-])(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|(?:xox[a-z]|xapp)-[A-Za-z0-9-]{10,}|dapi[0-9a-f]{32}(?:-\d+)?|gl(?:pat|rt|dt)-[\w-]{20,}|npm_[A-Za-z0-9]{30,}|pypi-[\w-]{30,}|dbt[cu]_[\w-]{20,}|hf_[A-Za-z0-9]{20,}|hv[sb]\.[\w-]{20,}|ya29\.[\w-]{20,}|dckr_pat_[\w-]{20,}|SG\.[\w-]{16,}\.[\w-]{16,}|(?:sk|rk)_live_[A-Za-z0-9]{16,})/g
  },
  // Keys of AI providers and Google. The digit keeps names such as sk-learn-... out.
  { kind: 'API key', re: /(?<![\w-])(?:sk-(?:ant-|proj-|(?=[A-Za-z_-]*\d))[\w-]{16,}|AIza[\w-]{20,})/g },
  { kind: 'access token', re: /(?<=(?<!\w)bearer\s{1,4})(?=[\w.~+/-]*\d)[\w.~+/-]{16,}=*/gi }
];

/** The part of an address that works like a password. */
const IN_ADDRESS: readonly RegExp[] = [
  /([?&;](?:x-(?:amz|goog)-(?:signature|security-token)|signature|sig)=)([^&\s"']{8,})/gi,
  /(https:\/\/(?:hooks\.slack\.com\/(?:services|workflows|triggers)|(?:\w+\.)?discord(?:app)?\.com\/api\/webhooks|[\w.-]{1,100}\.webhook\.office\.com\/webhookb2)\/)([^\s"'<>]+)/gi
];

function maskKnown(input: string, work: Work): string {
  let line = input;
  for (const { kind, re } of KNOWN) {
    line = line.replace(re, (value) => {
      work.found.push({ kind, value });
      return PLACEHOLDER;
    });
  }
  for (const pattern of IN_ADDRESS) {
    line = line.replace(pattern, (_all, head: string, value: string) => {
      work.found.push({ kind: NAMED, value });
      return `${head}${PLACEHOLDER}`;
    });
  }
  return line;
}

/* ------------------------------------------------- over several lines ---- */

const BEGIN_KEY = /-----BEGIN[A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----/;
const END_KEY = /-----END[A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----/;
/** A line inside a key: base64, or one of the few headers. */
const KEY_BODY = /^(?:[A-Za-z0-9+/=]+|(?:Proc-Type|DEK-Info|Version|Comment|Hash):.*)?$/;

const LEVELS = '(?:TRACE|DEBUG|INFO|NOTICE|WARN(?:ING)?|ERROR|CRITICAL|FATAL)';
/** What a logger writes before its text. Without it the text of a second line cannot be judged. */
const PREFIX = new RegExp(
  '^\\s*(?:' +
    // [2026-12-30T01:00:00.000+0000] {subprocess.py:106} INFO -
    '\\[?\\d{4}-\\d\\d-\\d\\d[T ,]+\\d\\d:\\d\\d:\\d\\d[\\d.,:+Z-]*(?:\\s?UTC)?\\]?\\s*(?:\\{[^{}]{0,200}\\}\\s*)?' +
    `(?:-?\\s*[\\w.$]{1,100}\\s*-\\s*)?(?:\\[?${LEVELS}\\]?)?\\s*(?:[-|:]\\s*)?` +
    // INFO:root: or [INFO]
    `|\\[?${LEVELS}\\]?(?::[\\w.]{1,100})?\\s*[-|:]?\\s*)`,
);

/** Kubernetes and AWS: the name on one line, and "value: ..." on the next. */
const NAME_AS_VALUE = new RegExp(`^(?:-\\s*)?["']?(?:name|key)["']?\\s*:\\s*["']?${ANY_NAME}["']?\\s*,?$`, 'i');
const VALUE_OF_A_NAME = /^["']?(?:value|default|defaultValue)["']?\s*:\s*/i;

/** One value and nothing else: "abc", abc, 'abc', \ */
function isBareValue(body: string): boolean {
  if (/^\\*["'`]/.test(body)) return /^\\*(["'`]).*\1\s*[,;)\]}]*\s*\\?$/.test(body);
  return /^[^\s{}[\]]+\s*\\?$/.test(body) && !/[^:/]:$|^-+$/.test(body) && !DESCRIPTION.test(body);
}

interface Result {
  text: string;
  found: Secret[];
}

const ESC = String.fromCharCode(27);
/** Colours of a terminal stand between a name and its value. */
const ANSI = new RegExp(`${ESC}(?:\\[[0-9;?]*[ -/]*[@-~]|\\][^${ESC}]*(?:${ESC}\\\\)?)`, 'g');
const stripAnsi = (line: string): string => (line.includes(ESC) ? line.replace(ANSI, '') : line);

/** Mask the lines of one text. The state goes from line to line, so call it with all of them. */
function maskLines(lines: readonly string[]): Result[] {
  const results: Result[] = [];
  let insideKey = false;
  let waiting: { kind: Reason; prefixed: boolean } | undefined;

  for (let i = 0; i < lines.length; i += 1) {
    const work: Work = { found: [] };
    let line = stripAnsi(lines[i]!);
    const prefix = PREFIX.exec(line)?.[0].length ?? 0;
    const body = line.slice(prefix).trim();
    const was = waiting;
    waiting = undefined;

    /* A private key. It ends with its END line, or where something else begins. */
    if (insideKey) {
      const ends = END_KEY.test(line);
      if (ends || KEY_BODY.test(body)) {
        insideKey = !ends;
        results.push({ text: PLACEHOLDER, found: [] });
        continue;
      }
      insideKey = false;
    }
    const begin = BEGIN_KEY.exec(line);
    if (begin) {
      work.found.push({ kind: 'private key', value: '' });
      const rest = line.slice(begin.index);
      const end = END_KEY.exec(rest);
      // Behind a key on one line, everything else stays.
      const upTo = end ? end.index + end[0].length : /^(?:-----[A-Z0-9 ]+-----)(?:[A-Za-z0-9+/=]|\\[nr]|\s)*/.exec(rest)![0].length;
      insideKey = !end && begin.index + upTo >= line.length;
      line = `${line.slice(0, begin.index)}${PLACEHOLDER}${rest.slice(upTo)}`;
    }

    /* The value of a name on the line before. */
    if (was && was.prefixed === prefix > 0 && body !== '') {
      let start = line.length - line.slice(prefix).trimStart().length;
      if (was.kind === 'named') start += VALUE_OF_A_NAME.exec(body)?.[0].length ?? 0;
      const value = readValue(line, start);
      const wanted =
        was.kind === 'continued' ||
        (was.kind === 'named' && VALUE_OF_A_NAME.test(body)) ||
        (was.kind === 'next' && isBareValue(body)) ||
        (was.kind === 'block' && !/^["']?[\w.-]+["']?\s*[:=]|^\]/.test(body) && body.split(/\s+/).length < 3);
      if (value && wanted && line[value.start] !== '-' && !REFERENCE.test(line.slice(value.start, value.end))) {
        const end = was.kind === 'block' ? line.length : value.end;
        work.found.push({ kind: NAMED, value: line.slice(value.start, end) });
        line = line.slice(0, value.start) + PLACEHOLDER + line.slice(end);
        if (was.kind === 'block') waiting = was;
      }
    }

    if (NAME_AS_VALUE.test(body)) work.waits = 'named';
    line = maskNamed(line, ASSIGNMENT, work);
    line = maskNamed(line, SHORT_ASSIGNMENT, work);
    line = maskNamed(line, FLAG, work);
    line = maskPlaces(line, work);
    line = maskAddresses(line, work);
    line = maskKnown(line, work);
    results.push({ text: line, found: work.found });

    if (work.waits) waiting = { kind: work.waits, prefixed: prefix > 0 };
    if (work.open) i = maskOpenQuote(lines, i, prefix > 0, work.open, results);
  }
  return results;
}

/**
 * A quoted value goes on until its closing quote, some lines below. When there is
 * none before the next record of the log, the line was cut off and only that line
 * is concerned. Returns the last line that was dealt with.
 */
function maskOpenQuote(
  lines: readonly string[],
  from: number,
  prefixed: boolean,
  open: { quote: string; escapes: number },
  results: Result[],
): number {
  for (let j = from + 1; j < Math.min(lines.length, from + 40); j += 1) {
    const line = stripAnsi(lines[j]!);
    if (PREFIX.exec(line)?.[0].length && !prefixed) return from;
    const quotes = line.split(open.quote).length - 1;
    if (quotes === 0) continue;
    if (quotes % 2 === 0) return from;
    for (let k = from + 1; k < j; k += 1) results.push({ text: PLACEHOLDER, found: [] });
    const rest = line.slice(line.indexOf(open.quote));
    const after = maskLines([rest])[0]!;
    results.push({ text: PLACEHOLDER + after.text, found: after.found });
    return j;
  }
  return from;
}

/** Take every credential out of a text, and say what was found. */
export function maskSecrets(text: string): { text: string; found: Secret[] } {
  const results = maskLines(text.split('\n'));
  return {
    text: results.map((each) => each.text).join('\n'),
    found: results.flatMap((each) => each.found)
  };
}
