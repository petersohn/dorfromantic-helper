import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  viewChild,
} from '@angular/core';
import { MapService, tileMapKey } from './map.service';
import { DebugService } from './debug.service';
import {
  LogicalCoordinate,
  TileType,
  tileTypes as tileTypeConfigs,
} from './mapTypes';
import { NgStyle } from '@angular/common';
import { CandidateDisplayComponent } from './candidateDisplay.component';
import { SummaryItemComponent } from './summary-item.component';

type SummaryItem = {
  edges: LogicalCoordinate[];
  marks: LogicalCoordinate[];
};

@Component({
  selector: 'sidebar',
  standalone: true,
  imports: [NgStyle, CandidateDisplayComponent, SummaryItemComponent],
  templateUrl: './sidebar.component.html',
  styleUrl: './sidebar.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SidebarComponent {
  private readonly mapService = inject(MapService);
  private readonly debugService = inject(DebugService);
  private readonly downloader =
    viewChild<ElementRef<HTMLAnchorElement>>('downloader');
  private readonly uploader =
    viewChild<ElementRef<HTMLInputElement>>('uploader');
  public get tileTypes() {
    return tileTypeConfigs;
  }

  public tileKeys(): TileType[] {
    return Object.keys(tileTypeConfigs)
      .map(Number)
      .filter((k): k is TileType => !isNaN(k));
  }

  public canUndoTile = this.mapService.canUndoTile;
  public canUndoPlacement = this.mapService.canUndoPlacement;
  public canAddTile = computed(() => !this.mapService.candidate().isComplete());
  public canClearTile = computed(() => !this.mapService.candidate().isEmpty());
  public summaryItems = computed(() => this.calculateSummary());
  public edgeTypeFilters = this.mapService.edgeTypeFilters;
  public showDebug = this.debugService.showDebug;

  public onDebugClick(event: MouseEvent) {
    this.showDebug.set((event.target as HTMLInputElement).checked);
  }

  public getColor(type: TileType): string {
    return tileTypeConfigs[type].color;
  }

  public addTile(type: TileType) {
    this.mapService.addTile(type);
  }

  public fillTile(type: TileType) {
    this.mapService.fillTile(type);
  }

  public canFilterEdgeType(type: TileType): boolean {
    return this.mapService.canFilterEdgeType(type);
  }

  public setEdgeTypeFilter(type: TileType, event: Event): void {
    this.mapService.setEdgeTypeFilter(
      type,
      (event.target as HTMLInputElement).checked,
    );
  }

  public undoPlacement(event: MouseEvent) {
    this.mapService.undoPlacement(!event.shiftKey);
  }

  public undoTile() {
    this.mapService.undoTile();
  }

  public clearTile() {
    this.mapService.clearCandidate();
  }

  public resetGame() {
    if (confirm('Really reset the game?')) {
      this.mapService.reset();
    }
  }

  public export() {
    const data = this.mapService.serializeGame();
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);

    const element = this.downloader()!.nativeElement;
    if (element.href) {
      URL.revokeObjectURL(element.href);
    }
    element.href = url;
    element.click();
  }

  public import() {
    this.uploader()!.nativeElement.click();
  }

  public uploaded() {
    const files = this.uploader()!.nativeElement.files;
    if (!files || files.length === 0) {
      return;
    }
    const reader = new FileReader();
    reader.addEventListener('load', (event: ProgressEvent) => {
      if (event.target) {
        const data = (event.target as FileReader).result as string;
        this.mapService.deserializeGame(data);
      }
    });
    reader.readAsText(files[0]);
  }

  private calculateSummary(): SummaryItem[] {
    const result: SummaryItem[] = [];
    for (let i = 0; i < 6; ++i) {
      result.push({ edges: [], marks: [] });
    }

    if (!this.mapService.candidate().isComplete()) {
      return result;
    }

    const marks = new Set(this.mapService.marks().map((m) => tileMapKey(m)));

    for (const edge of this.mapService.filteredEdges()) {
      if (!edge.item.isGood()) {
        continue;
      }

      const item = result[edge.item.all - 1];
      item.edges.push(edge.coordinate);
      if (marks.has(tileMapKey(edge.coordinate))) {
        item.marks.push(edge.coordinate);
      }
    }
    return result;
  }
}
