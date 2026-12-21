/**
 * OriginZero Model Intelligence — Structured Retriever.
 *
 * Queries structured representations (tables, named columns, cell filters,
 * headings/sections, page numbers, document types, versions, and metadata)
 * with row/column coordinate extraction rather than treating tables as flat text.
 */
import type {RetrievalSearchFilters, StructuredCellMatch} from '../types/retrievalTypes.ts';
import {matchesPostFilters} from './keywordRetriever.ts';
import type {ChunkWithArtifactInfo, RetrievalStore} from './retrievalStore.ts';

export interface StructuredChunkHit extends ChunkWithArtifactInfo {
  matchedCells: StructuredCellMatch[];
}

export class StructuredRetriever {
  private readonly store: RetrievalStore;

  constructor(store: RetrievalStore) {
    this.store = store;
  }

  async search(input: {
    tenantId: string;
    query: string;
    filters?: RetrievalSearchFilters;
    limit: number;
  }): Promise<StructuredChunkHit[]> {
    const filters = input.filters ?? {};
    const candidates = await this.store.listCandidateChunksWithArtifacts({
      tenantId: input.tenantId,
      filters,
      limit: 800,
    });

    const tokens = input.query
      .toLowerCase()
      .split(/\s+/)
      .map((t) => t.replace(/[^a-z0-9_.$-]/gi, ''))
      .filter((t) => t.length >= 2);

    const hasColumnFilter = Boolean(filters.tableColumns && filters.tableColumns.length > 0);
    const hasCellFilter = Boolean(filters.cellFilters && filters.cellFilters.length > 0);
    const requestedColsLower = new Set((filters.tableColumns ?? []).map((c) => c.toLowerCase()));

    const hits: StructuredChunkHit[] = [];

    for (const candidate of candidates) {
      if (!matchesPostFilters(candidate, filters)) continue;
      const ch = candidate.chunk;

      if (ch.chunkType === 'table') {
        const headers = Array.isArray(ch.contentJson?.headers)
          ? (ch.contentJson.headers as unknown[]).map((h) => String(h ?? '').trim())
          : [];
        const rows = Array.isArray(ch.contentJson?.rows)
          ? (ch.contentJson.rows as Array<Array<unknown>>)
          : [];
        const rowOffset =
          typeof ch.contentJson?.rowOffset === 'number' ? ch.contentJson.rowOffset : 0;

        if (hasColumnFilter) {
          const hasAllRequested = Array.from(requestedColsLower).every((reqCol) =>
            headers.some((h) => h.toLowerCase() === reqCol || h.toLowerCase().includes(reqCol))
          );
          if (!hasAllRequested) continue;
        }

        const matchedCells: StructuredCellMatch[] = [];
        let tableScore = 0;

        for (let rIdx = 0; rIdx < rows.length; rIdx++) {
          const rawRow = Array.isArray(rows[rIdx]) ? rows[rIdx] : [];
          const rowObj: Record<string, unknown> = {};
          headers.forEach((h, idx) => {
            rowObj[h || `col_${idx + 1}`] = rawRow[idx] ?? null;
          });

          // Enforce explicit cellFilters if supplied
          if (hasCellFilter && filters.cellFilters) {
            let rowMatchesCellFilters = true;
            for (const cf of filters.cellFilters) {
              const colIdx = headers.findIndex(
                (h) => h.toLowerCase() === cf.column.toLowerCase()
              );
              if (colIdx === -1) {
                rowMatchesCellFilters = false;
                break;
              }
              const cellStr = String(rawRow[colIdx] ?? '').toLowerCase();
              if (cf.equals !== undefined && cellStr !== cf.equals.toLowerCase()) {
                rowMatchesCellFilters = false;
                break;
              }
              if (cf.contains !== undefined && !cellStr.includes(cf.contains.toLowerCase())) {
                rowMatchesCellFilters = false;
                break;
              }
            }
            if (!rowMatchesCellFilters) continue;

            // Matched explicit cell filters -> record matched cells
            for (const cf of filters.cellFilters) {
              const colIdx = headers.findIndex(
                (h) => h.toLowerCase() === cf.column.toLowerCase()
              );
              if (colIdx >= 0) {
                matchedCells.push({
                  rowIndex: rowOffset + rIdx,
                  columnName: headers[colIdx],
                  value: (rawRow[colIdx] as any) ?? null,
                  row: rowObj,
                });
              }
            }
            tableScore += 1.0;
            continue;
          }

          // Match query tokens against row cells & column headers
          let rowTokenHits = 0;
          for (let cIdx = 0; cIdx < rawRow.length; cIdx++) {
            const colName = headers[cIdx] || `Column_${cIdx + 1}`;
            const valStr = String(rawRow[cIdx] ?? '');
            const combined = `${colName} ${valStr}`.toLowerCase();
            const matchedToks = tokens.filter((t) => combined.includes(t));
            if (matchedToks.length > 0) {
              rowTokenHits += matchedToks.length;
              matchedCells.push({
                rowIndex: rowOffset + rIdx,
                columnName: colName,
                value: (rawRow[cIdx] as any) ?? null,
                row: rowObj,
              });
            }
          }
          if (rowTokenHits > 0) {
            tableScore += rowTokenHits / Math.max(1, tokens.length);
          } else if (hasColumnFilter && tokens.length === 0) {
            tableScore += 0.6;
          }
        }

        // Also boost if table headers themselves match query tokens
        const headerHits = tokens.filter((t) =>
          headers.some((h) => h.toLowerCase().includes(t))
        ).length;
        if (headerHits > 0 && !hasCellFilter) {
          tableScore += (headerHits / Math.max(1, tokens.length)) * 0.5;
        }

        if (tableScore > 0 || (hasCellFilter && matchedCells.length > 0)) {
          hits.push({
            ...candidate,
            score: Number(Math.min(1, tableScore / Math.max(1, Math.min(3, rows.length))).toFixed(6)),
            matchedCells,
          });
        }
      } else if (!hasColumnFilter && !hasCellFilter) {
        // Non-table structured filter match (pageNumber, sectionHeading, documentTypes, metadata)
        const hasStructuralFilter = Boolean(
          filters.sectionHeading ||
            filters.pageNumber ||
            filters.documentTypes?.length ||
            filters.versionNumber ||
            (filters.metadata && Object.keys(filters.metadata).length > 0)
        );
        if (!hasStructuralFilter) continue;

        const textLower = `${ch.sectionHeading ?? ''} ${ch.contentText}`.toLowerCase();
        const tokMatch =
          tokens.length > 0
            ? tokens.filter((t) => textLower.includes(t)).length / tokens.length
            : 0.7;
        if (tokMatch > 0 || tokens.length === 0) {
          hits.push({
            ...candidate,
            score: Number((0.4 + 0.6 * tokMatch).toFixed(6)),
            matchedCells: [],
          });
        }
      }
    }

    hits.sort((a, b) => b.score - a.score);
    return hits.slice(0, input.limit);
  }
}
