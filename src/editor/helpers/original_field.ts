/** What a field held before a command changed it, or that it wasn't there at all. */
export class OriginalField {
  private kept?: { existed: boolean; value: unknown };

  /** Only the first time: a command also runs again on redo and when it takes in the next one. */
  keep(thing: object, field: string): void {
    this.kept ??= {
      existed: field in thing,
      value: (thing as Record<string, unknown>)[field],
    };
  }

  putBack(thing: object, field: string): void {
    if (!this.kept) {
      return;
    }
    if (this.kept.existed) {
      (thing as Record<string, unknown>)[field] = this.kept.value;
    } else {
      delete (thing as Record<string, unknown>)[field];
    }
  }

  /** Never true for a field that wasn't there: setting it to anything is a change. */
  is(value: unknown): boolean {
    return !!this.kept?.existed && this.kept.value === value;
  }
}
