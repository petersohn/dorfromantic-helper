import { computed, Injectable, signal } from '@angular/core';
import { DisplayPosition } from './displayPosition';
import {
  PhysicalCoordinate,
  LogicalCoordinate,
  Edge,
  LogicalItem,
  oppositeDirection,
  Tile,
  TileType,
  tileTypes,
  UndoHighlight,
} from './mapTypes';
import { logical2Screen } from './drawHelper';

export function tileMapKey(c: LogicalCoordinate) {
  return `${c.x},${c.y}`;
}

function toTileType(value: TileType | string): TileType {
  if (typeof value === 'number') {
    return value as TileType;
  }
  const found = Object.entries(TileType).find(([k]) => k === value);
  if (found) {
    return Number(found[1]) as TileType;
  }
  return TileType.Unknown;
}

interface Match {
  from: TileType;
  to: TileType;
}

interface HistoryItem {
  coordinate: LogicalCoordinate;
  hadMark: boolean;
}

@Injectable()
export class MapService {
  constructor() {
    this.updateTiles();
  }

  private readonly matchMap: Match[] = [
    {
      from: TileType.River,
      to: TileType.Lake,
    },
    {
      from: TileType.River,
      to: TileType.WaterStation,
    },
    {
      from: TileType.Lake,
      to: TileType.WaterStation,
    },
    {
      from: TileType.Lake,
      to: TileType.Grassland,
    },
    {
      from: TileType.Railway,
      to: TileType.WaterStation,
    },
    {
      from: TileType.Grassland,
      to: TileType.WaterStation,
    },
  ];

  private readonly onlyMatch: TileType[] = [TileType.River, TileType.Railway];

  public readonly displayPosition = signal<DisplayPosition>(
    new DisplayPosition(new PhysicalCoordinate(0, 0), 0),
  );

  private tileMap = new Map<string, LogicalItem<Tile>>();
  private readonly tiles_ = signal<LogicalItem<Tile>[]>([]);
  public readonly tiles = computed(() => this.tiles_());
  public readonly edges = computed(() => this.getEdges());
  private readonly edgeTypeFilters_ = signal<ReadonlySet<TileType>>(new Set());
  public readonly edgeTypeFilters = computed(() => this.edgeTypeFilters_());
  public readonly filteredEdges = computed(() =>
    this.edges().filter((edge) => this.edgePassesTypeFilter(edge.item)),
  );

  private history: HistoryItem[] = [];
  private candidateHistory: Tile[] = [];

  private canUndoPlacement_ = signal<boolean>(false);
  public canUndoPlacement = computed(() => this.canUndoPlacement_());

  private canUndoTile_ = signal<boolean>(false);
  public canUndoTile = computed(() => this.canUndoTile_());

  private candidate_ = signal<Tile>(new Tile());
  public candidate = computed(() => this.candidate_());
  private candidateStack: Tile[] = [];

  private markMap = new Map<string, LogicalCoordinate>();
  private readonly marks_ = signal<LogicalCoordinate[]>([]);
  public readonly marks = computed(() => this.marks_());

  private windowSize: PhysicalCoordinate | null = null;

  private flashing_ = signal<boolean>(false);
  public flashing = computed(() => this.flashing_());

  private undoHighlight_ = signal<UndoHighlight | null>(null);
  public undoHighlight = computed(() => this.undoHighlight_());

  public flashScreen(): void {
    this.flashing_.set(true);
    setTimeout(() => {
      this.flashing_.set(false);
    }, 100);
  }

  public setWindowSize(size: PhysicalCoordinate) {
    this.windowSize = size;
  }

  public getWindowSize(): PhysicalCoordinate {
    if (this.windowSize === null) {
      throw new Error('No window size');
    }
    return this.windowSize;
  }

  public init() {
    if (!this.windowSize) {
      throw new Error('Size needs to be set');
    }
    const data = window.localStorage.getItem('Game');
    let loaded = false;
    if (data) {
      try {
        this.deserializeGame(data);
        loaded = true;
      } catch (e) {
        console.error(e);
      }
    }

    if (!loaded) {
      this.reset();
    }
  }

  public reset() {
    this.tileMap = new Map([
      [
        '0,0',
        {
          coordinate: new LogicalCoordinate(0, 0),
          item: Tile.singleTile(TileType.Grassland),
        },
      ],
    ]);
    this.updateTiles();
    if (this.windowSize) {
      this.displayPosition.set(new DisplayPosition(this.windowSize.div(2), 0));
    }
    this.history = [];
    this.candidateStack = [];
    this.markMap = new Map();
    this.setCandidate(new Tile());
    this.candidateHistory = [];

    this.updateCanUndoPlacement();
    this.updateCanUndoTile();
    this.updateMarks();
  }

  public moveToPosition(screen: PhysicalCoordinate) {
    this.displayPosition.update((dp) => {
      const physical = dp.screen2Physical(screen);
      return new DisplayPosition(
        dp.offset.sub(physical).add(this.getWindowSize().div(2)),
        dp.zoomLevel,
      );
    });
  }

  public canAddCandidate(
    coordinate: LogicalCoordinate,
    checkValidity: boolean,
  ): boolean {
    if (this.tileMap.has(tileMapKey(coordinate))) {
      return false;
    }

    const c = this.candidate();
    return (
      c.isComplete() && (!checkValidity || !!this.getEdge(c, coordinate, 0))
    );
  }

  public addCandidate(coordinate: LogicalCoordinate): void {
    const c = this.candidate();
    if (!c.isComplete()) {
      throw new Error('Not ready');
    }

    const key = tileMapKey(coordinate);
    this.tileMap.set(key, { coordinate, item: c });
    const hadMark = this.removeMark_(coordinate);
    this.history.push({ coordinate, hadMark });
    this.popCandidate();
    this.updateTiles();
    this.updateCanUndoPlacement();

    this.candidateHistory = [];
    this.updateCanUndoTile();

    this.saveGame();
  }

  public rotateCandidate(delta: number) {
    const amount = delta > 0 ? -1 : 1;
    this.candidate_.update((c) => c.rotate(amount));
  }

  public undoPlacement(jump: boolean): void {
    const item = this.history.pop();
    if (!item) {
      return;
    }

    const key = tileMapKey(item.coordinate);
    const last = this.tileMap.get(key);
    if (last) {
      this.tileMap.delete(key);
      this.pushCandidate(last.item);
    }

    if (item.hadMark) {
      this.addMark(item.coordinate);
    }

    this.undoHighlight_.set({
      coordinate: item.coordinate,
      startTime: performance.now(),
    });

    if (jump) {
      this.moveToPosition(logical2Screen(item.coordinate));
    }

    this.updateCanUndoPlacement();
    this.candidateHistory = [];
    this.updateCanUndoTile();
    this.updateTiles();
    this.saveGame();
  }

  public clearUndoHighlight(): void {
    this.undoHighlight_.set(null);
  }

  public undoTile(): void {
    const tile = this.candidateHistory.pop();
    if (!tile) {
      return;
    }

    this.setCandidate(tile);
    this.updateCanUndoTile();
  }

  public removeTile(coordinate: LogicalCoordinate): void {
    const key = tileMapKey(coordinate);
    const tile = this.tileMap.get(key);
    if (tile) {
      this.tileMap.delete(key);
      this.updateTiles();
      this.pushCandidate(tile.item);
    }
    this.saveGame();
  }

  public getTile(coordinate: LogicalCoordinate): LogicalItem<Tile> | null {
    return this.tileMap.get(tileMapKey(coordinate)) ?? null;
  }

  public addMark(coord: LogicalCoordinate) {
    const key = tileMapKey(coord);
    if (this.tileMap.has(key)) {
      return;
    }
    this.markMap.set(key, coord);
    this.updateMarks();
    this.saveGame();
  }

  public removeMark(coord: LogicalCoordinate) {
    if (this.removeMark_(coord)) {
      this.saveGame();
    }
  }

  public hasMark(coord: LogicalCoordinate) {
    return this.markMap.has(tileMapKey(coord));
  }

  public saveGame(): void {
    const data = this.serializeGame();
    window.localStorage.setItem('Game', data);
  }

  public serializeGame(): string {
    const data = {
      o: this.displayPosition().offset,
      z: this.displayPosition().zoomLevel,
      t: this.tiles().map((t) => ({
        c: t.coordinate,
        i: t.item.serialize(),
      })),
      h: this.history.map((item) => ({ c: item.coordinate, m: item.hadMark })),
      m: this.marks(),
    };
    return JSON.stringify(data);
  }

  public deserializeGame(input: string) {
    const save = JSON.parse(input);
    const tiles = save?.t;
    const data = Array.isArray(tiles)
      ? {
          offset: save.o,
          zoomLevel: save.z,
          tiles: tiles.map(({ c, i }) => ({ coordinate: c, item: i })),
          history: save.h?.map(({ c, m }: { c: unknown; m?: unknown }) => ({
            coordinate: c,
            hadMark: m,
          })),
          marks: save.m,
        }
      : save;
    if (
      !this.is_coordinate(data.offset) ||
      !(
        typeof data.zoomLevel === 'number' ||
        (data.zoomLevel === undefined && typeof data.zoom === 'number')
      ) ||
      typeof data.tiles !== 'object'
    ) {
      throw new Error('Bad input');
    }

    const tileMap = new Map<string, LogicalItem<Tile>>();
    for (const tile of data.tiles) {
      if (
        !this.is_coordinate(tile.coordinate) ||
        typeof tile.item !== 'object'
      ) {
        throw new Error('Bad input');
      }
      const rawItems = Array.from(tile.item) as (TileType | string)[];
      const items: TileType[] = rawItems.map((item: TileType | string) => {
        const converted = toTileType(item);
        if (!tileTypes[converted]) {
          throw new Error('Bad input');
        }
        return converted;
      });
      const coordinate = new LogicalCoordinate(
        tile.coordinate.x,
        tile.coordinate.y,
      );
      tileMap.set(tileMapKey(coordinate), {
        coordinate,
        item: new Tile(items),
      });
    }

    const marks = data.marks ?? [];
    for (const mark of marks) {
      if (!this.is_coordinate(mark)) {
        throw new Error('Bad input');
      }
    }

    const history = data.history ?? [];
    for (const item of history) {
      if (!this.is_coordinate(item.coordinate)) {
        throw new Error('Bad input');
      }
      if (item.hadMark !== undefined && typeof item.hadMark !== 'boolean') {
        throw new Error('Bad input');
      }
    }

    this.history = history;
    this.candidateStack = [];
    this.updateCanUndoPlacement();

    const coordinate = new PhysicalCoordinate(data.offset.x, data.offset.y);
    if (data.zoomLevel !== undefined) {
      this.displayPosition.set(new DisplayPosition(coordinate, data.zoomLevel));
    } else {
      this.displayPosition.set(DisplayPosition.fromZoom(coordinate, data.zoom));
    }
    this.tileMap = tileMap;
    this.updateTiles();

    this.markMap = new Map(
      marks.map((m: LogicalCoordinate) => [tileMapKey(m), m]),
    );
    this.updateMarks();
  }

  public addTile(type: TileType) {
    this.updateCandidate((c) => {
      if (c.isComplete()) {
        throw new Error('Tile is full');
      }

      this.candidateHistory.push(c);
      return c.add(type);
    });
    this.updateCanUndoTile();
  }

  public fillTile(type: TileType) {
    this.updateCandidate((c) => {
      if (c.isComplete()) {
        throw new Error('Tile is full');
      }

      this.candidateHistory.push(c);
      return !tileTypes[type].normal ? Tile.singleTile(type) : c.fill(type);
    });
    this.updateCanUndoTile();
  }

  public clearCandidate(): void {
    this.popCandidate();
    this.candidateHistory = [];
    this.updateCanUndoTile();
  }

  public canFilterEdgeType(type: TileType): boolean {
    const candidate = this.candidate();
    if (!candidate.isComplete()) {
      return false;
    }

    for (let side = 0; side < 6; ++side) {
      if (this.doesMatch(candidate.getItem(side), type)) {
        return true;
      }
    }
    return false;
  }

  public setEdgeTypeFilter(type: TileType, enabled: boolean): void {
    if (enabled && !this.canFilterEdgeType(type)) {
      return;
    }

    this.edgeTypeFilters_.update((filters) => {
      const updated = new Set(filters);
      if (enabled) {
        updated.add(type);
      } else {
        updated.delete(type);
      }
      return updated;
    });
  }

  public edgePassesTypeFilter(edge: Edge): boolean {
    for (const type of this.edgeTypeFilters_()) {
      if (!edge.neighborTypes.includes(type)) {
        return false;
      }
    }
    return true;
  }

  private updateCanUndoTile(): void {
    this.canUndoTile_.set(this.candidateHistory.length !== 0);
  }

  private updateCanUndoPlacement(): void {
    this.canUndoPlacement_.set(this.history.length !== 0);
  }

  private removeMark_(coord: LogicalCoordinate): boolean {
    if (this.markMap.delete(tileMapKey(coord))) {
      this.updateMarks();
      return true;
    }
    return false;
  }

  private is_coordinate(obj: any) {
    return (
      typeof obj === 'object' &&
      typeof obj.x === 'number' &&
      typeof obj.y === 'number'
    );
  }

  private updateMarks() {
    this.marks_.set(Array.from(this.markMap.values()));
  }

  private pushCandidate(tile: Tile): void {
    this.updateCandidate((c) => {
      if (c.isComplete()) {
        this.candidateStack.push(c);
      }
      return tile;
    });
  }

  private popCandidate(): void {
    const c = this.candidateStack.pop();
    this.setCandidate(c ?? new Tile());
  }

  private setCandidate(candidate: Tile): void {
    if (candidate === this.candidate_()) {
      return;
    }
    this.candidate_.set(candidate);
    this.edgeTypeFilters_.set(new Set());
  }

  private updateCandidate(update: (candidate: Tile) => Tile): void {
    this.setCandidate(update(this.candidate_()));
  }

  private updateTiles(): void {
    this.tiles_.set(Array.from(this.tileMap.values()));
  }

  private getEdge(
    candidate: Tile,
    coordinate: LogicalCoordinate,
    rotation: number,
  ): Edge | null {
    const neighbors = coordinate.neighbors();
    let all = 0;
    let good = 0;
    const neighborTypes: TileType[] = [];
    for (let i = 0; i < neighbors.length; ++i) {
      const tile = this.tileMap.get(tileMapKey(neighbors[i]));
      if (tile) {
        const a = candidate.getItem((i + rotation) % 6);
        const b = tile.item.getItem(oppositeDirection(i));
        neighborTypes.push(b);
        const matches = this.doesMatch(a, b);
        if (
          (this.onlyMatch.includes(a) || this.onlyMatch.includes(b)) &&
          !matches
        ) {
          return null;
        }
        ++all;
        if (matches) {
          ++good;
        }
      }
    }
    if (all !== 0) {
      return new Edge(all, good, neighborTypes);
    }
    return null;
  }

  private getEdges(): LogicalItem<Edge>[] {
    const candidate = this.candidate();
    if (!candidate.isComplete()) {
      return [];
    }

    const freeCoordinates = new Map<string, LogicalCoordinate>();

    this.tiles_();
    for (const tile of this.tileMap.values()) {
      for (const c of tile.coordinate.neighbors()) {
        const key = tileMapKey(c);
        if (!this.tileMap.has(key)) {
          freeCoordinates.set(key, c);
        }
      }
    }

    const result: LogicalItem<Edge>[] = [];

    for (const coordinate of freeCoordinates.values()) {
      let edge: Edge | null = null;
      for (let rotation = 0; rotation < 6; ++rotation) {
        const newEdge = this.getEdge(candidate, coordinate, rotation);
        if (newEdge && (!edge || newEdge.good > edge.good)) {
          edge = newEdge;
        }
      }

      if (edge) {
        result.push({ coordinate, item: edge });
      }
    }

    return result;
  }

  private doesMatch(from: TileType, to: TileType) {
    return (
      from === to ||
      this.matchMap.some(
        (m) =>
          (m.from === from && m.to === to) || (m.from === to && m.to === from),
      )
    );
  }
}
