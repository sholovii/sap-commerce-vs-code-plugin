// A Quartz cron expression (what a Trigger's cronExpression holds: SAP's Trigger reads it with
// org.quartz.CronExpression) read in words. Seconds come first; 6 or 7 fields: seconds, minutes,
// hours, day of month, month, day of week (1 is Sunday), and an optional year. `?` stands for
// "no value" in one of the two day fields, `L` for last, `W` for the nearest weekday, `#` for the
// nth day of the week in the month. What isn't described with certainty gets no sentence: the
// fields are shown named instead.

export interface CronField {
  /** `Seconds`, `Minutes`, … */
  name: string;
  text: string;
  /** The field in words; undefined when it isn't described. */
  words?: string;
}

export interface CronReading {
  fields: CronField[];
  /** Why Quartz doesn't accept the expression. */
  error?: string;
  /** The whole expression in words, when every field is described. */
  sentence?: string;
}

interface FieldSpec {
  name: string;
  unit: string;
  min: number;
  max: number;
  names?: readonly string[];
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth'];

const SPECS: readonly FieldSpec[] = [
  { name: 'Seconds', unit: 'second', min: 0, max: 59 },
  { name: 'Minutes', unit: 'minute', min: 0, max: 59 },
  { name: 'Hours', unit: 'hour', min: 0, max: 23 },
  { name: 'Day of month', unit: 'day', min: 1, max: 31 },
  { name: 'Month', unit: 'month', min: 1, max: 12, names: MONTHS },
  { name: 'Day of week', unit: 'day of the week', min: 1, max: 7, names: DAYS },
  { name: 'Year', unit: 'year', min: 1970, max: 2099 },
];
const [SECONDS, MINUTES, HOURS, DAY_OF_MONTH, MONTH, DAY_OF_WEEK, YEAR] = [0, 1, 2, 3, 4, 5, 6] as const;

/** Quartz's messages for values out of range. */
const RANGE_MESSAGES = [
  'Minute and Second values must be between 0 and 59',
  'Minute and Second values must be between 0 and 59',
  'Hour values must be between 0 and 23',
  'Day of month values must be between 1 and 31',
  'Month values must be between 1 and 12',
  'Day-of-Week values must be between 1 and 7',
  '',
];
/** The largest increment Quartz takes in each field. */
const MAX_INCREMENT = [59, 59, 23, 31, 12, 7, Infinity];

/** What one field means. */
type Parsed =
  | { kind: 'none' }
  | { kind: 'set'; values: number[]; full: boolean; text: string }
  /** L, W or # in a day field: described by its own words. */
  | { kind: 'special'; words: string }
  /** Accepted by Quartz, or maybe, but not described here. */
  | { kind: 'unsure' }
  | { kind: 'error'; message: string };

class CronError extends Error {}

export function readCronExpression(expression: string): CronReading {
  // Quartz reads the expression in upper case.
  const parts = expression.trim().toUpperCase().split(/\s+/).filter(Boolean);
  const fields: CronField[] = parts.slice(0, 7).map((text, i) => ({ name: SPECS[i]!.name, text }));
  if (parts.length < 6) return { fields, error: parts.length ? `${parts.length} fields: Quartz needs 6 or 7 (seconds, minutes, hours, day of month, month, day of week, and a year if wanted)` : 'The expression is empty' };
  if (parts.length > 7) return { fields, error: `${parts.length} fields: Quartz takes at most 7` };

  const parsed = parts.map((text, i) => parseField(text, i));
  const error = parsed.find((p): p is Extract<Parsed, { kind: 'error' }> => p.kind === 'error');
  const domNone = parsed[DAY_OF_MONTH]!.kind === 'none';
  const dowNone = parsed[DAY_OF_WEEK]!.kind === 'none';
  let dayError: string | undefined;
  if (!error && domNone === dowNone) {
    dayError = domNone
      ? "'?' can only be specified for Day-of-Month -OR- Day-of-Week."
      : 'Support for specifying both a day-of-week AND a day-of-month parameter is not implemented: one of the two day fields must be ?';
  }
  parsed.forEach((p, i) => {
    const words = fieldWords(p, i);
    if (words) fields[i]!.words = words;
  });
  if (error || dayError) return { fields, error: error?.message ?? dayError };
  if (parsed.some((p) => p.kind === 'unsure')) return { fields };
  return { fields, sentence: sentence(parsed) };
}

function parseField(raw: string, index: number): Parsed {
  const spec = SPECS[index]!;
  try {
    if (raw.includes('?')) {
      if (index !== DAY_OF_MONTH && index !== DAY_OF_WEEK) throw new CronError("'?' can only be specified for Day-of-Month or Day-of-Week.");
      if (raw !== '?') throw new CronError(`'?' stands alone in its field, not "${raw}"`);
      return { kind: 'none' };
    }
    if (/[LW#]/.test(raw.replace(/[A-Z]{3}/g, (name) => (spec.names?.includes(name) ? '' : name)))) return special(raw, index);
    const values = new Set<number>();
    for (const item of raw.split(',')) {
      const result = item === '' ? undefined : addItem(item, index, values);
      if (result === 'unsure') return { kind: 'unsure' };
      if (result === undefined) throw new CronError(`Can't read "${item}" in ${spec.name.toLowerCase()}`);
    }
    const sorted = [...values].sort((a, b) => a - b);
    return { kind: 'set', values: sorted, full: index !== YEAR ? sorted.length === spec.max - spec.min + 1 : raw === '*', text: raw };
  } catch (e) {
    if (e instanceof CronError) return { kind: 'error', message: e.message };
    throw e;
  }
}

/** One item of a list: `*`, `5`, `MON`, `1-5`, `*\/15`, `0/15`, `10-40/10`. Returns 'unsure' for what Quartz reads in a way not described here. */
function addItem(item: string, index: number, values: Set<number>): true | 'unsure' | undefined {
  const spec = SPECS[index]!;
  // A / with nothing before it is read as */ (Quartz does).
  const m = /^(\*|\d+|[A-Z]+)?(?:-(\d+|[A-Z]+))?(?:\/(\d*))?$/.exec(item);
  if (!m || (m[1] === undefined && (m[3] === undefined || m[2] !== undefined))) return undefined;
  const [, startText = '*', endText, stepText] = m;
  // Quartz ignores what follows a name and a /: not described.
  if (stepText !== undefined && (/[A-Z]/.test(startText!) || /[A-Z]/.test(endText ?? ''))) return 'unsure';
  if (stepText === '') throw new CronError("'/' must be followed by an integer.");
  if (startText === '*' && endText !== undefined) return undefined;
  const step = stepText === undefined ? 1 : Number(stepText);
  if (step === 0) return 'unsure';
  if (step > MAX_INCREMENT[index]!) throw new CronError(`An increment of ${step} is more than ${spec.name.toLowerCase()} take (at most ${MAX_INCREMENT[index]})`);
  if (index === YEAR && startText === '*' && stepText === undefined) return true;
  // A step of years without an end runs to a last year this doesn't know.
  if (index === YEAR && stepText !== undefined && endText === undefined) return 'unsure';
  const start = startText === '*' ? spec.min : value(startText!, index);
  // `5/15` runs to the end of the field, `*\/15` from its start.
  const end = endText !== undefined ? value(endText, index) : stepText !== undefined || startText === '*' ? spec.max : start;
  if (end < start) {
    if (index === YEAR) throw new CronError('Start year must be less than stop year');
    // Quartz wraps around: 22-2 in hours is 22, 23, 0, 1, 2.
    const size = spec.max - spec.min + 1;
    for (let v = start; v <= end + size; v += step) values.add(((v - spec.min) % size) + spec.min);
    return true;
  }
  for (let v = start; v <= end; v += step) values.add(v);
  return true;
}

function value(text: string, index: number): number {
  const spec = SPECS[index]!;
  if (/^\d+$/.test(text)) {
    const n = Number(text);
    // Years aren't checked: Quartz takes any.
    if (index !== YEAR && (n < spec.min || n > spec.max)) throw new CronError(RANGE_MESSAGES[index]!);
    return n;
  }
  const at = spec.names?.indexOf(text) ?? -1;
  if (at < 0) {
    if (index === MONTH) throw new CronError(`Invalid Month value: '${text}'`);
    if (index === DAY_OF_WEEK) throw new CronError(`Invalid Day-of-Week value: '${text}'`);
    throw new CronError(`Illegal characters for this position: '${text}'`);
  }
  return at + 1;
}

/** `L`, `W` and `#`, which only the day fields take, each alone in its field. */
function special(raw: string, index: number): Parsed {
  if (index === SECONDS || index === MINUTES || index === HOURS) throw new CronError("'L' not expected in seconds, minutes or hours fields.");
  if (index !== DAY_OF_MONTH && index !== DAY_OF_WEEK) throw new CronError(`L, W and # aren't valid in the ${SPECS[index]!.name.toLowerCase()} field`);
  if (index === DAY_OF_WEEK) {
    if (raw.includes(',') && raw.includes('L')) throw new CronError("Support for specifying 'L' with other days of the week is not implemented");
    if (raw.split('#').length > 2) throw new CronError('Support for specifying multiple "nth" days is not implemented.');
    if (raw === 'L') return { kind: 'set', values: [7], full: false, text: raw };
    const last = /^(\d+|[A-Z]{3})L$/.exec(raw);
    if (last) return { kind: 'special', words: `the last ${DAY_NAMES[value(last[1]!, index) - 1]} of the month` };
    const nth = /^(\d+|[A-Z]{3})#(\d+)$/.exec(raw);
    if (nth) {
      const day = value(nth[1]!, index);
      const n = Number(nth[2]);
      if (n < 1 || n > 5) throw new CronError("A numeric value between 1 and 5 must follow the '#' option");
      return { kind: 'special', words: `the ${ORDINALS[n - 1]} ${DAY_NAMES[day - 1]} of the month` };
    }
    if (raw.includes('W')) throw new CronError("'W' option is not valid in the day of week field");
    return { kind: 'unsure' };
  }
  if (raw.includes('#')) throw new CronError("'#' option is not valid in the day of month field");
  if (raw === 'L') return { kind: 'special', words: 'the last day of the month' };
  if (raw === 'LW') return { kind: 'special', words: 'the last weekday (Monday to Friday) of the month' };
  const offset = /^L-(\d+)(W?)$/.exec(raw);
  if (offset) {
    const n = Number(offset[1]);
    if (n > 30) throw new CronError('Offset from last day must be <= 30');
    const before = n === 0 ? 'the last day of the month' : `the day ${n} ${n === 1 ? 'day' : 'days'} before the last day of the month`;
    return { kind: 'special', words: offset[2] ? `the weekday (Monday to Friday) nearest ${before}` : before };
  }
  const weekday = /^(\d+)W$/.exec(raw);
  if (weekday) {
    const n = Number(weekday[1]);
    if (n > 31) throw new CronError("The 'W' option does not make sense with values larger than 31 (max number of days in a month)");
    if (n < 1) throw new CronError(RANGE_MESSAGES[DAY_OF_MONTH]!);
    return { kind: 'special', words: `the weekday (Monday to Friday) nearest day ${n} of the month, in the same month` };
  }
  // L or W with a list or range: not described.
  return { kind: 'unsure' };
}

// --- Words ------------------------------------------------------------------------------

const list = (items: string[]) => (items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
const pad = (n: number) => String(n).padStart(2, '0');

function label(n: number, index: number): string {
  if (index === MONTH) return MONTH_NAMES[n - 1]!;
  if (index === DAY_OF_WEEK) return DAY_NAMES[n - 1]!;
  return String(n);
}

/** A run of consecutive values, or undefined. */
function run(values: number[]): { from: number; to: number } | undefined {
  if (values.length < 3) return undefined;
  for (let i = 1; i < values.length; i++) if (values[i] !== values[i - 1]! + 1) return undefined;
  return { from: values[0]!, to: values.at(-1)! };
}

/**
 * Values that repeat every `step` through the whole field and start again in the next minute,
 * hour, day…: `*\/15` or `5/15` in minutes. Not for a step that doesn't divide the field (0/7 in
 * seconds gives 56 and then 0: not "every 7 seconds").
 */
function uniformStep(values: number[], spec: FieldSpec): { step: number; start: number } | undefined {
  if (values.length < 2) return undefined;
  const step = values[1]! - values[0]!;
  const size = spec.max - spec.min + 1;
  if (step < 2 || size % step !== 0 || values[0]! - spec.min >= step || values.length !== size / step) return undefined;
  for (let i = 1; i < values.length; i++) if (values[i]! - values[i - 1]! !== step) return undefined;
  return { step, start: values[0]! };
}

/** The values of a set in words, with a preposition where it reads better: "every 15 minutes", "minute 30", "hours 8 through 18". */
function setWords(parsed: Extract<Parsed, { kind: 'set' }>, index: number): string {
  const spec = SPECS[index]!;
  const { values } = parsed;
  if (parsed.full) return `every ${spec.unit}`;
  if (index === YEAR) {
    const progression = values.length > 2 && values.every((v, i) => i === 0 || v - values[i - 1]! === values[1]! - values[0]!);
    if (progression && values[1]! - values[0]! > 1) return `every ${values[1]! - values[0]!} years from ${values[0]} through ${values.at(-1)}`;
  }
  const plural = index === DAY_OF_WEEK || index === MONTH ? '' : `${spec.unit}s `;
  const single = index === DAY_OF_WEEK || index === MONTH ? '' : `${spec.unit} `;
  if (values.length === 1) return `${single}${label(values[0]!, index)}`;
  const uniform = index === YEAR ? undefined : uniformStep(values, spec);
  if (uniform && index !== MONTH && index !== DAY_OF_WEEK) {
    return `every ${uniform.step} ${spec.unit}s${uniform.start !== spec.min ? ` starting at ${spec.unit} ${uniform.start}` : ''}`;
  }
  const consecutive = run(values);
  if (consecutive) return `${plural}${label(consecutive.from, index)} through ${label(consecutive.to, index)}`;
  return `${plural}${list(values.map((v) => label(v, index)))}`;
}

function fieldWords(parsed: Parsed, index: number): string | undefined {
  switch (parsed.kind) {
    case 'none':
      return 'no value (the other day field decides)';
    case 'special':
      return parsed.words;
    case 'set':
      return setWords(parsed, index);
    default:
      return undefined;
  }
}

const isSet = (p: Parsed): p is Extract<Parsed, { kind: 'set' }> => p.kind === 'set';
const isSingle = (p: Parsed) => isSet(p) && p.values.length === 1;
const isFull = (p: Parsed) => isSet(p) && p.full;

function timeWords(seconds: Parsed, minutes: Parsed, hours: Parsed): string {
  if (isSet(seconds) && isSet(minutes) && isSet(hours) && isSingle(seconds) && isSingle(minutes) && isSingle(hours)) {
    const [s, m, h] = [seconds.values[0]!, minutes.values[0]!, hours.values[0]!];
    return `at ${pad(h)}:${pad(m)}${s ? `:${pad(s)}` : ''}`;
  }
  const words = (p: Parsed, index: number) => {
    const text = setWords(p as Extract<Parsed, { kind: 'set' }>, index);
    // "minute 30", "minutes 0 and 30" read with "at"; "every …" stand alone.
    return text.startsWith('every ') ? text : `at ${text}`;
  };
  const parts: { index: number; parsed: Parsed }[] = [];
  const secondsZero = isSingle(seconds) && (seconds as Extract<Parsed, { kind: 'set' }>).values[0] === 0;
  if (!secondsZero) parts.push({ index: SECONDS, parsed: seconds });
  // Every second of every minute: the minutes say nothing more.
  if (!(parts.length && words(seconds, SECONDS).startsWith('every ') && isFull(minutes) && isFull(hours))) parts.push({ index: MINUTES, parsed: minutes });
  // "every 15 minutes" needs no "of every hour"; "at minute 30" does.
  const last = parts.at(-1)!;
  const lastWords = words(last.parsed, last.index);
  if (!isFull(hours) || !lastWords.startsWith('every ')) parts.push({ index: HOURS, parsed: hours });
  return parts.map((p, i) => (i === 0 ? words(p.parsed, p.index) : setWords(p.parsed as Extract<Parsed, { kind: 'set' }>, p.index))).join(' of ');
}

function sentence(parsed: Parsed[]): string {
  const [seconds, minutes, hours, dom, month, dow, year] = parsed as [Parsed, Parsed, Parsed, Parsed, Parsed, Parsed, Parsed | undefined];
  const time = timeWords(seconds, minutes, hours);
  let days: string;
  const day = dom.kind === 'none' ? dow : dom;
  const index = dom.kind === 'none' ? DAY_OF_WEEK : DAY_OF_MONTH;
  if (day.kind === 'special') days = `on ${day.words}`;
  else if (isFull(day)) days = 'every day';
  else if (index === DAY_OF_MONTH) {
    const values = (day as Extract<Parsed, { kind: 'set' }>).values;
    const consecutive = run(values);
    days = consecutive ? `on days ${consecutive.from} through ${consecutive.to} of the month` : `on ${values.length === 1 ? 'day' : 'days'} ${list(values.map(String))} of the month`;
  } else days = `on ${setWords(day as Extract<Parsed, { kind: 'set' }>, DAY_OF_WEEK)}`;
  const parts = [time, days];
  if (!isFull(month)) parts.push(`in ${setWords(month as Extract<Parsed, { kind: 'set' }>, MONTH)}`);
  if (year && !isFull(year)) {
    const words = setWords(year as Extract<Parsed, { kind: 'set' }>, YEAR);
    parts.push(words.startsWith('every ') ? words : `in ${words.replace(/^years? /, '')}`);
  }
  const text = parts.join(', ');
  return `${text[0]!.toUpperCase()}${text.slice(1)}`;
}
