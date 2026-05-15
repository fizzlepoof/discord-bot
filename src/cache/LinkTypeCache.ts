class LinkTypeCache {
  private types = new Set<string>();

  seed(types: string[]): void {
    types.forEach((t) => this.types.add(t));
  }

  has(type: string): boolean {
    return this.types.has(type);
  }

  add(type: string): void {
    this.types.add(type);
  }

  remove(type: string): void {
    this.types.delete(type);
  }
}

export default new LinkTypeCache();
