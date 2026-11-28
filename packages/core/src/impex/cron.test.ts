import { describe, expect, it } from 'vitest';
import { readCronExpression } from './cron';

const sentence = (expression: string) => readCronExpression(expression).sentence;
const error = (expression: string) => readCronExpression(expression).error;
const words = (expression: string) => readCronExpression(expression).fields.map((f) => `${f.name}: ${f.words ?? '-'}`);

describe('readCronExpression', () => {
  it('reads times of day', () => {
    expect(sentence('0 0 2 * * ?')).toBe('At 02:00, every day');
    expect(sentence('30 15 23 ? * *')).toBe('At 23:15:30, every day');
    expect(sentence('0 0 0 * * ? *')).toBe('At 00:00, every day');
  });

  it('reads repeats within the hour and the day', () => {
    expect(sentence('0 0/15 * * * ?')).toBe('Every 15 minutes, every day');
    expect(sentence('0 */5 * * * ?')).toBe('Every 5 minutes, every day');
    // Quartz reads a / with nothing before it as */.
    expect(sentence('0 /15 * * * ?')).toBe('Every 15 minutes, every day');
    expect(sentence('0 5/15 * * * ?')).toBe('Every 15 minutes starting at minute 5, every day');
    expect(sentence('*/10 * * * * ?')).toBe('Every 10 seconds, every day');
    expect(sentence('0 * * * * ?')).toBe('Every minute, every day');
    expect(sentence('* * * * * ?')).toBe('Every second, every day');
    expect(sentence('0 30 * * * ?')).toBe('At minute 30 of every hour, every day');
    expect(sentence('0 0 */2 * * ?')).toBe('At minute 0 of every 2 hours, every day');
    expect(sentence('0 0 8-18 * * ?')).toBe('At minute 0 of hours 8 through 18, every day');
    expect(sentence('0 0 8,12,16 * * ?')).toBe('At minute 0 of hours 8, 12 and 16, every day');
    expect(sentence('0 0/30 8-17 ? * MON-FRI')).toBe('Every 30 minutes of hours 8 through 17, on Monday through Friday');
    expect(sentence('0 * 3 * * ?')).toBe('Every minute of hour 3, every day');
  });

  it("doesn't call a step that doesn't divide the field a regular repeat", () => {
    // 56 and then 0 of the next minute: 4 seconds apart, not 7.
    expect(sentence('0/7 * * * * ?')).toBe('At seconds 0, 7, 14, 21, 28, 35, 42, 49 and 56 of every minute, every day');
    expect(sentence('0 0 */5 * * ?')).toBe('At minute 0 of hours 0, 5, 10, 15 and 20, every day');
    expect(sentence('0 0 10-20/5 * * ?')).toBe('At minute 0 of hours 10, 15 and 20, every day');
  });

  it('keeps the minutes when the seconds are fixed', () => {
    expect(sentence('15 * * * * ?')).toBe('At second 15 of every minute, every day');
    expect(sentence('30 5 * * * ?')).toBe('At second 30 of minute 5 of every hour, every day');
    expect(sentence('10-20 * * * * ?')).toBe('At seconds 10 through 20 of every minute, every day');
  });

  it('reads ranges that wrap around, as Quartz does', () => {
    expect(sentence('0 0 22-2 * * ?')).toBe('At minute 0 of hours 0, 1, 2, 22 and 23, every day');
    expect(sentence('0 0 12 ? * FRI-MON')).toBe('At 12:00, on Sunday, Monday, Friday and Saturday');
  });

  it('reads days of the month and of the week', () => {
    expect(sentence('0 0 1 1 * ?')).toBe('At 01:00, on day 1 of the month');
    expect(sentence('0 0 1 1,15 * ?')).toBe('At 01:00, on days 1 and 15 of the month');
    expect(sentence('0 0 1 1-7 * ?')).toBe('At 01:00, on days 1 through 7 of the month');
    expect(sentence('0 0 1 ? * 2')).toBe('At 01:00, on Monday');
    expect(sentence('0 0 1 ? * 1,7')).toBe('At 01:00, on Sunday and Saturday');
    expect(sentence('0 0 1 ? * mon,wed,fri')).toBe('At 01:00, on Monday, Wednesday and Friday');
    expect(sentence('0 0 1 ? * *')).toBe('At 01:00, every day');
  });

  it('reads L, W and #', () => {
    expect(sentence('0 0 23 L * ?')).toBe('At 23:00, on the last day of the month');
    expect(sentence('0 0 23 L-3 * ?')).toBe('At 23:00, on the day 3 days before the last day of the month');
    expect(sentence('0 0 23 L-1W * ?')).toBe('At 23:00, on the weekday (Monday to Friday) nearest the day 1 day before the last day of the month');
    expect(sentence('0 0 23 LW * ?')).toBe('At 23:00, on the last weekday (Monday to Friday) of the month');
    expect(sentence('0 0 9 15W * ?')).toBe('At 09:00, on the weekday (Monday to Friday) nearest day 15 of the month, in the same month');
    expect(sentence('0 0 9 ? * 6L')).toBe('At 09:00, on the last Friday of the month');
    expect(sentence('0 0 9 ? * FRIL')).toBe('At 09:00, on the last Friday of the month');
    expect(sentence('0 0 9 ? * 2#1')).toBe('At 09:00, on the first Monday of the month');
    expect(sentence('0 0 9 ? * MON#3')).toBe('At 09:00, on the third Monday of the month');
    // L alone in the day of week is 7, Saturday.
    expect(sentence('0 0 9 ? * L')).toBe('At 09:00, on Saturday');
  });

  it('reads months and years', () => {
    expect(sentence('0 0 6 1 1 ?')).toBe('At 06:00, on day 1 of the month, in January');
    expect(sentence('0 0 6 1 JAN-MAR ?')).toBe('At 06:00, on day 1 of the month, in January through March');
    expect(sentence('0 0 6 1 1/3 ?')).toBe('At 06:00, on day 1 of the month, in January, April, July and October');
    expect(sentence('0 0 6 1 * ? 2027')).toBe('At 06:00, on day 1 of the month, in 2027');
    expect(sentence('0 0 6 1 * ? 2027-2029')).toBe('At 06:00, on day 1 of the month, in 2027 through 2029');
    expect(sentence('0 0 6 1 * ? 2027-2031/2')).toBe('At 06:00, on day 1 of the month, every 2 years from 2027 through 2031');
    expect(sentence('0 0 6 1 * ? *')).toBe('At 06:00, on day 1 of the month');
  });

  it('names the fields, also without a sentence', () => {
    expect(words('0 0/15 8 ? * MON-FRI')).toEqual([
      'Seconds: second 0',
      'Minutes: every 15 minutes',
      'Hours: hour 8',
      'Day of month: no value (the other day field decides)',
      'Month: every month',
      'Day of week: Monday through Friday',
    ]);
    // A list with L or W, a name with a step, a step of years without an end: fields only.
    for (const expression of ['0 0 1 1,L * ?', '0 0 1 1-5W * ?', '0 0 1 ? * MON/2', '0 0 1 1 * ? 2027/2', '0 0/0 1 * * ?']) {
      const reading = readCronExpression(expression);
      expect(reading.sentence, expression).toBeUndefined();
      expect(reading.error, expression).toBeUndefined();
      expect(reading.fields.length, expression).toBeGreaterThanOrEqual(6);
    }
    expect(words('0 0 1 1,L * ?')[3]).toBe('Day of month: -');
  });

  it("says why Quartz doesn't accept an expression", () => {
    expect(error('0 0 2 * *')).toMatch(/^5 fields: Quartz needs 6 or 7/);
    expect(error('0 0 2 * * ? 2027 1')).toBe('8 fields: Quartz takes at most 7');
    expect(error('')).toBe('The expression is empty');
    expect(error('0 0 2 * * *')).toMatch(/^Support for specifying both a day-of-week AND a day-of-month/);
    expect(error('0 0 2 ? * ?')).toBe("'?' can only be specified for Day-of-Month -OR- Day-of-Week.");
    expect(error('? 0 2 * * ?')).toBe("'?' can only be specified for Day-of-Month or Day-of-Week.");
    expect(error('60 0 2 * * ?')).toBe('Minute and Second values must be between 0 and 59');
    expect(error('0 0 24 * * ?')).toBe('Hour values must be between 0 and 23');
    expect(error('0 0 2 32 * ?')).toBe('Day of month values must be between 1 and 31');
    expect(error('0 0 2 * 13 ?')).toBe('Month values must be between 1 and 12');
    expect(error('0 0 2 ? * 0')).toBe('Day-of-Week values must be between 1 and 7');
    expect(error('0 0 2 ? * MOX')).toBe("Invalid Day-of-Week value: 'MOX'");
    expect(error('0 0 2 * JUX ?')).toBe("Invalid Month value: 'JUX'");
    expect(error('0 0 L * * ?')).toBe("'L' not expected in seconds, minutes or hours fields.");
    expect(error('0 0 2 ? * 2#6')).toBe("A numeric value between 1 and 5 must follow the '#' option");
    expect(error('0 0 2 ? * 2#1,3#1')).toBe('Support for specifying multiple "nth" days is not implemented.');
    expect(error('0 0 2 ? * 2L,3')).toBe("Support for specifying 'L' with other days of the week is not implemented");
    expect(error('0 0 2 L-31 * ?')).toBe('Offset from last day must be <= 30');
    expect(error('0 0 2 32W * ?')).toMatch(/^The 'W' option does not make sense/);
    expect(error('0 0/ 2 * * ?')).toBe("'/' must be followed by an integer.");
    expect(error('0 0/61 2 * * ?')).toMatch(/^An increment of 61/);
    expect(error('0 0 2 * * ? 2030-2027')).toBe('Start year must be less than stop year');
    // The fields are still named.
    expect(readCronExpression('0 0 24 * * ?').fields.map((f) => f.name)).toEqual(['Seconds', 'Minutes', 'Hours', 'Day of month', 'Month', 'Day of week']);
  });
});
