import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

/** JSON ファイル 1 つに丸ごと保存する小さな保存庫。file が null ならメモリだけ（テスト用） */
abstract class JsonFile<T> {
  protected data: T;
  private loaded: Promise<void> | null = null;
  private saving: Promise<void> = Promise.resolve();

  constructor(
    private readonly file: string | null,
    initial: T,
  ) {
    this.data = initial;
  }

  protected load(): Promise<void> {
    this.loaded ??= (async () => {
      if (!this.file) return;
      try {
        this.data = JSON.parse(await readFile(this.file, "utf8")) as T;
      } catch {
        // 初回はファイルが無い
      }
    })();
    return this.loaded;
  }

  protected persist(): Promise<void> {
    const file = this.file;
    if (!file) return Promise.resolve();
    // 書き込みを直列化して、同時保存でファイルが壊れないようにする
    this.saving = this.saving
      .then(async () => {
        await mkdir(path.dirname(file), { recursive: true });
        const tmp = `${file}.tmp`;
        await writeFile(tmp, JSON.stringify(this.data), "utf8");
        await rename(tmp, file);
      })
      .catch((err) => console.error(`[store] ${file} の保存に失敗:`, err));
    return this.saving;
  }
}

/** id を持つレコードの一覧（新しい順） */
export class Collection<T extends { id: string; userId: string }> extends JsonFile<T[]> {
  constructor(
    file: string | null,
    /** ユーザーごとに残す最大件数（古いものから消す）。0 なら無制限 */
    private readonly maxPerUser = 0,
  ) {
    super(file, []);
  }

  async list(userId: string, filter: (item: T) => boolean = () => true): Promise<T[]> {
    await this.load();
    return this.data.filter((x) => x.userId === userId && filter(x));
  }

  async get(userId: string, id: string): Promise<T | undefined> {
    await this.load();
    return this.data.find((x) => x.userId === userId && x.id === id);
  }

  async insert(item: T): Promise<T> {
    await this.load();
    this.data.unshift(item);
    if (this.maxPerUser > 0) {
      const mine = this.data.filter((x) => x.userId === item.userId);
      if (mine.length > this.maxPerUser) {
        const drop = new Set(mine.slice(this.maxPerUser).map((x) => x.id));
        this.data = this.data.filter((x) => !drop.has(x.id));
      }
    }
    await this.persist();
    return item;
  }

  /** 見つかれば update で書き換えて保存し、新しい値を返す */
  async update(userId: string, id: string, update: (item: T) => T): Promise<T | undefined> {
    await this.load();
    const i = this.data.findIndex((x) => x.userId === userId && x.id === id);
    if (i < 0) return undefined;
    this.data[i] = update(this.data[i]);
    await this.persist();
    return this.data[i];
  }

  async remove(userId: string, id: string): Promise<boolean> {
    await this.load();
    const before = this.data.length;
    this.data = this.data.filter((x) => !(x.userId === userId && x.id === id));
    if (this.data.length === before) return false;
    await this.persist();
    return true;
  }
}

/** キーと値の保存庫 */
export class KeyValue<V> extends JsonFile<Record<string, V>> {
  constructor(file: string | null) {
    super(file, {});
  }

  async get(key: string): Promise<V | undefined> {
    await this.load();
    return Object.hasOwn(this.data, key) ? this.data[key] : undefined;
  }

  async set(key: string, value: V): Promise<void> {
    await this.load();
    this.data[key] = value;
    await this.persist();
  }

  async delete(key: string): Promise<void> {
    await this.load();
    delete this.data[key];
    await this.persist();
  }
}
