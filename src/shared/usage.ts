export function calendarDay(ms = Date.now()) {
  return new Date(ms + 330 * 60000).toISOString().slice(0, 10);
}
export type Visit = { name: string; solo: number; multi: number };
export type Entry = { at: number; name: string; text: string };
export type Dashboard = {
  day: string;
  visits: Visit[];
  reports: Entry[];
  errors: Entry[];
  truncated: boolean;
  usage: Record<string, number>;
};
