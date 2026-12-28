/**
 * Builds a small iMediaTouch .OUT file in memory, so the parser can be tested
 * without a real station log. The layout is described in iMediaTouchParser.ts.
 */
const FIELDS: Array<[name: string, length: number]> = [
  ["SEQ_NUM", 10],
  ["CONTRACT", 10],
  ["DESCRIPTIO", 34],
  ["SCHED_DUR", 6],
  ["SCHED_TIME", 9],
  ["ID", 7],
  ["TAG", 9],
  ["SOURCE", 4],
  ["CTYPE", 4],
  ["SYNC_2_TIM", 1],
  ["FILL_SRCE", 1],
  ["STAT", 1],
  ["SRC_CART", 1],
  ["TRAY", 1],
  ["CPY_TYPE", 1],
  ["CPY_DIRNUM", 2],
  ["CPY_CUE", 1],
  ["FADED", 1],
  ["ATTN", 2],
  ["GOAL", 2],
  ["ADDR", 1],
  ["STRT_LEVL", 1],
  ["STRT_DUR", 2],
  ["END_LEVL", 1],
  ["END_DUR", 2],
  ["CUED", 2],
  ["SECS", 1],
  ["MINS", 1],
  ["RUN_DATE", 8],
  ["RUN_TIME", 8],
  ["RUN_DUR", 8],
  ["FNAME", 13],
  ["UID", 4],
  ["BUFFERID", 4],
  ["BUFFERPOS", 4],
  ["OUTFLAGS", 4],
  ["TITLE", 32],
  ["ARTIST", 32],
  ["AUDTIMEPNT", 32],
  ["AUDVOLPNT", 8],
  ["EOMTIMEMS", 4],
  ["STOPTIMEMS", 4],
  ["BREAKID", 4],
  ["BREAKDUR", 4],
];

const DESCRIPTOR_START = 258;
const DESCRIPTOR_SIZE = 28;
const RECORD_SIZE = 1 + FIELDS.reduce((sum, [, length]) => sum + length, 0);

export interface OutRecord {
  ID?: string;
  TITLE?: string;
  ARTIST?: string;
  CTYPE?: string;
  SCHED_TIME?: string;
  SCHED_DUR?: string;
  RUN_DATE?: string;
  RUN_TIME?: string;
  RUN_DUR?: string;
  deleted?: boolean;
}

export function makeOutFile(records: OutRecord[], opts = { withHeader: true }): Buffer {
  const header = Buffer.alloc(DESCRIPTOR_START + FIELDS.length * DESCRIPTOR_SIZE);
  header[0] = 0xed;
  if (opts.withHeader) {
    FIELDS.forEach(([name, length], i) => {
      const at = DESCRIPTOR_START + i * DESCRIPTOR_SIZE;
      header.write(name, at, "latin1");
      header[at + 12] = length;
    });
  }
  const body = records.map((record) => {
    const row = Buffer.alloc(RECORD_SIZE, 0x20);
    if (record.deleted) row[0] = 0x2a;
    let at = 1;
    for (const [name, length] of FIELDS) {
      const value = (record as Record<string, unknown>)[name];
      if (typeof value === "string") row.write(value.slice(0, length), at, "latin1");
      at += length;
    }
    return row;
  });
  return Buffer.concat([header, ...body]);
}
