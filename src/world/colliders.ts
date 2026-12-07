type Circle = { x: number; z: number; r: number };

/** Static circle colliders in a uniform grid; resolve() pushes a moving circle out. */
export class Colliders {
  private cells = new Map<string, Circle[]>();
  private maxR = 0;

  constructor(private cell = 8) {}

  private key(ix: number, iz: number) {
    return `${ix},${iz}`;
  }

  add(x: number, z: number, r: number) {
    const k = this.key(Math.floor(x / this.cell), Math.floor(z / this.cell));
    let list = this.cells.get(k);
    if (!list) this.cells.set(k, (list = []));
    list.push({ x, z, r });
    this.maxR = Math.max(this.maxR, r);
  }

  /** Drop every circle whose middle lies within `r` of x, z (a tree felled, a wall knocked down); returns them. */
  removeNear(x: number, z: number, r: number) {
    const gone: { x: number; z: number; r: number }[] = [];
    const reach = Math.ceil(r / this.cell);
    const cx = Math.floor(x / this.cell);
    const cz = Math.floor(z / this.cell);
    for (let i = cx - reach; i <= cx + reach; i++)
      for (let j = cz - reach; j <= cz + reach; j++) {
        const list = this.cells.get(this.key(i, j));
        if (!list) continue;
        for (let k = list.length - 1; k >= 0; k--) if (Math.hypot(list[k].x - x, list[k].z - z) <= r) gone.push(...list.splice(k, 1));
      }
    return gone;
  }

  resolve(x: number, z: number, radius: number): { x: number; z: number } {
    const reach = Math.ceil((this.maxR + radius) / this.cell);
    const cx = Math.floor(x / this.cell);
    const cz = Math.floor(z / this.cell);
    for (let i = cx - reach; i <= cx + reach; i++) {
      for (let j = cz - reach; j <= cz + reach; j++) {
        const list = this.cells.get(this.key(i, j));
        if (!list) continue;
        for (const c of list) {
          const dx = x - c.x;
          const dz = z - c.z;
          const min = c.r + radius;
          const d = Math.hypot(dx, dz);
          if (d >= min) continue;
          if (d < 1e-6) {
            x = c.x + min;
            z = c.z;
          } else {
            x = c.x + (dx / d) * min;
            z = c.z + (dz / d) * min;
          }
        }
      }
    }
    return { x, z };
  }
}
