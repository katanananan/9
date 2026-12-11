import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Appraisal } from "./types.js";

export interface HistoryEntry extends Appraisal {
  userId: string;
}

const MAX_ENTRIES_PER_USER = 100;

/** 査定履歴（メモリ + JSON ファイル）。ユーザーごとに新しい順で保持 */
export class History {
  private entries: HistoryEntry[] = [];
  private loaded = false;
  private saving: Promise<void> = Promise.resolve();

  constructor(private readonly file: string | null) {}

  private async load(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    if (!this.file) return;
    try {
      this.entries = JSON.parse(await readFile(this.file, "utf8")) as HistoryEntry[];
    } catch {
      this.entries = [];
    }
  }

  async add(userId: string, appraisal: Appraisal): Promise<void> {
    await this.load();
    this.entries.unshift({ ...appraisal, userId });
    const mine = this.entries.filter((e) => e.userId === userId);
    if (mine.length > MAX_ENTRIES_PER_USER) {
      const drop = new Set(mine.slice(MAX_ENTRIES_PER_USER).map((e) => e.id));
      this.entries = this.entries.filter((e) => !drop.has(e.id));
    }
    await this.persist();
  }

  async list(userId: string, limit = 50): Promise<HistoryEntry[]> {
    await this.load();
    return this.entries.filter((e) => e.userId === userId).slice(0, limit);
  }

  async latest(userId: string): Promise<HistoryEntry | undefined> {
    return (await this.list(userId, 1))[0];
  }

  private persist(): Promise<void> {
    const file = this.file;
    if (!file) return Promise.resolve();
    // 書き込みを直列化して、同時保存でファイルが壊れないようにする
    this.saving = this.saving
      .then(async () => {
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, JSON.stringify(this.entries), "utf8");
      })
      .catch((err) => console.error("[history] 保存に失敗:", err));
    return this.saving;
  }
}
