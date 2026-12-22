/// <reference types="vitest/jsdom" />

import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DebugService } from './debug.service';
import { MapService, tileMapKey } from './map.service';
import { PhysicalCoordinate, LogicalCoordinate, TileType } from './mapTypes';
import { SidebarComponent } from './sidebar.component';

describe('SidebarComponent edge filters', () => {
  let mapService: MapService;
  let debugService: DebugService;

  beforeEach(async () => {
    const storage = jsdom.window.localStorage;
    storage.clear();
    vi.stubGlobal('localStorage', storage);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    await TestBed.configureTestingModule({
      imports: [SidebarComponent],
      providers: [MapService, DebugService],
    }).compileComponents();
    mapService = TestBed.inject(MapService);
    debugService = TestBed.inject(DebugService);
    mapService.setWindowSize(new PhysicalCoordinate(800, 600));
    mapService.deserializeGame(
      JSON.stringify({
        offset: { x: 0, y: 0 },
        zoomLevel: 0,
        tiles: [
          {
            coordinate: new LogicalCoordinate(0, 0),
            item: [
              TileType.Grassland,
              TileType.Forest,
              TileType.Grassland,
              TileType.Forest,
              TileType.Grassland,
              TileType.Forest,
            ],
          },
        ],
      }),
    );
    mapService.addTile(TileType.Forest);
    mapService.fillTile(TileType.Grassland);
    mapService.addMark(new LogicalCoordinate(1, -1));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('filters counts and walking while preserving marks and restoring them on clear', () => {
    const fixture = TestBed.createComponent(SidebarComponent);
    fixture.detectChanges();

    const host = fixture.nativeElement as HTMLElement;
    const filter = host.querySelector<HTMLInputElement>(
      'input[aria-label="Require Forest edge"]',
    )!;
    const firstSummary = host.querySelectorAll(
      'summary-item',
    )[0] as HTMLElement;
    const summaryCanvas = firstSummary.querySelector('canvas')!;

    expect(filter.disabled).toBe(false);
    expect(firstSummary.textContent?.trim()).toBe('1/6');

    filter.checked = true;
    filter.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    expect(firstSummary.textContent?.trim()).toBe('3');
    expect(mapService.hasMark(new LogicalCoordinate(1, -1))).toBe(true);

    summaryCanvas.dispatchEvent(new MouseEvent('mousedown', { button: 0 }));
    expect(
      new Set(debugService.summaryTrace().map((coord) => tileMapKey(coord))),
    ).toEqual(new Set(['1,0', '0,1', '0,-1']));

    const moveToPosition = vi.spyOn(mapService, 'moveToPosition');
    summaryCanvas.dispatchEvent(
      new MouseEvent('mousedown', { button: 0, shiftKey: true }),
    );
    expect(moveToPosition).not.toHaveBeenCalled();
    expect(mapService.hasMark(new LogicalCoordinate(1, -1))).toBe(true);

    filter.checked = false;
    filter.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    expect(firstSummary.textContent?.trim()).toBe('1/6');
    expect(mapService.hasMark(new LogicalCoordinate(1, -1))).toBe(true);
  });
});
