/**
 * OriginZero Model Intelligence — Phase 12 SPDX License Validation & Detection.
 */
import {
  DatasetError,
  type DatasetLicenseSummary,
  type DatasetRecordRecord,
  type LicenseSource,
} from './types.ts';

export function isLicenseTrackingEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ORIGINZERO_LICENSE_TRACKING?.trim().toLowerCase() === 'true';
}

export interface SpdxLicenseOption {
  id: string;
  name: string;
}

export const SPDX_LICENSE_OPTIONS: readonly SpdxLicenseOption[] = [
  {id: 'MIT', name: 'MIT License'},
  {id: 'Apache-2.0', name: 'Apache License 2.0'},
  {id: 'BSD-2-Clause', name: 'BSD 2-Clause "Simplified" License'},
  {id: 'BSD-3-Clause', name: 'BSD 3-Clause "New" or "Revised" License'},
  {id: 'ISC', name: 'ISC License'},
  {id: '0BSD', name: 'BSD Zero Clause License'},
  {id: 'Unlicense', name: 'The Unlicense'},
  {id: 'GPL-2.0-only', name: 'GNU General Public License v2.0 only'},
  {id: 'GPL-2.0-or-later', name: 'GNU General Public License v2.0 or later'},
  {id: 'GPL-3.0-only', name: 'GNU General Public License v3.0 only'},
  {id: 'GPL-3.0-or-later', name: 'GNU General Public License v3.0 or later'},
  {id: 'LGPL-2.1-only', name: 'GNU Lesser General Public License v2.1 only'},
  {id: 'LGPL-2.1-or-later', name: 'GNU Lesser General Public License v2.1 or later'},
  {id: 'LGPL-3.0-only', name: 'GNU Lesser General Public License v3.0 only'},
  {id: 'LGPL-3.0-or-later', name: 'GNU Lesser General Public License v3.0 or later'},
  {id: 'AGPL-3.0-only', name: 'GNU Affero General Public License v3.0 only'},
  {id: 'AGPL-3.0-or-later', name: 'GNU Affero General Public License v3.0 or later'},
  {id: 'MPL-2.0', name: 'Mozilla Public License 2.0'},
  {id: 'EPL-1.0', name: 'Eclipse Public License 1.0'},
  {id: 'EPL-2.0', name: 'Eclipse Public License 2.0'},
  {id: 'BSL-1.0', name: 'Boost Software License 1.0'},
  {id: 'Zlib', name: 'zlib License'},
  {id: 'PostgreSQL', name: 'PostgreSQL License'},
  {id: 'Python-2.0', name: 'Python License 2.0'},
  {id: 'Artistic-2.0', name: 'Artistic License 2.0'},
  {id: 'AFL-3.0', name: 'Academic Free License v3.0'},
  {id: 'CDDL-1.0', name: 'Common Development and Distribution License 1.0'},
  {id: 'EUPL-1.2', name: 'European Union Public Licence 1.2'},
  {id: 'WTFPL', name: 'Do What The F*ck You Want To Public License'},
  {id: 'CC0-1.0', name: 'Creative Commons Zero v1.0 Universal'},
  {id: 'CC-BY-3.0', name: 'Creative Commons Attribution 3.0 Unported'},
  {id: 'CC-BY-4.0', name: 'Creative Commons Attribution 4.0 International'},
  {id: 'CC-BY-SA-3.0', name: 'Creative Commons Attribution Share Alike 3.0 Unported'},
  {id: 'CC-BY-SA-4.0', name: 'Creative Commons Attribution Share Alike 4.0 International'},
  {id: 'CC-BY-NC-4.0', name: 'Creative Commons Attribution Non Commercial 4.0 International'},
  {id: 'CC-BY-NC-SA-4.0', name: 'Creative Commons Attribution Non Commercial Share Alike 4.0 International'},
  {id: 'CC-BY-ND-4.0', name: 'Creative Commons Attribution No Derivatives 4.0 International'},
  {id: 'ODbL-1.0', name: 'Open Data Commons Open Database License v1.0'},
  {id: 'ODC-By-1.0', name: 'Open Data Commons Attribution License v1.0'},
  {id: 'PDDL-1.0', name: 'Open Data Commons Public Domain Dedication and License v1.0'},
  {id: 'OFL-1.1', name: 'SIL Open Font License 1.1'},
];

export const VALID_SPDX_IDS = new Set<string>(SPDX_LICENSE_OPTIONS.map((o) => o.id));

const CANONICAL_URL_TO_SPDX: Array<{pattern: RegExp; spdx: string}> = [
  {pattern: /spdx\.org\/licenses\/([A-Za-z0-9.-]+?)(?:\.html|\.json)?(?:[?#]|$)/i, spdx: '$GROUP1'},
  {pattern: /creativecommons\.org\/licenses\/by\/4\.0\/?/i, spdx: 'CC-BY-4.0'},
  {pattern: /creativecommons\.org\/licenses\/by\/3\.0\/?/i, spdx: 'CC-BY-3.0'},
  {pattern: /creativecommons\.org\/licenses\/by-sa\/4\.0\/?/i, spdx: 'CC-BY-SA-4.0'},
  {pattern: /creativecommons\.org\/licenses\/by-sa\/3\.0\/?/i, spdx: 'CC-BY-SA-3.0'},
  {pattern: /creativecommons\.org\/licenses\/by-nc\/4\.0\/?/i, spdx: 'CC-BY-NC-4.0'},
  {pattern: /creativecommons\.org\/licenses\/by-nc-sa\/4\.0\/?/i, spdx: 'CC-BY-NC-SA-4.0'},
  {pattern: /creativecommons\.org\/licenses\/by-nd\/4\.0\/?/i, spdx: 'CC-BY-ND-4.0'},
  {pattern: /creativecommons\.org\/publicdomain\/zero\/1\.0\/?/i, spdx: 'CC0-1.0'},
  {pattern: /opensource\.org\/licenses\/mit\/?/i, spdx: 'MIT'},
  {pattern: /opensource\.org\/licenses\/apache-2\.0\/?/i, spdx: 'Apache-2.0'},
  {pattern: /opensource\.org\/licenses\/bsd-3-clause\/?/i, spdx: 'BSD-3-Clause'},
  {pattern: /opensource\.org\/licenses\/bsd-2-clause\/?/i, spdx: 'BSD-2-Clause'},
  {pattern: /apache\.org\/licenses\/LICENSE-2\.0/i, spdx: 'Apache-2.0'},
  {pattern: /gnu\.org\/licenses\/gpl-3\.0/i, spdx: 'GPL-3.0-only'},
  {pattern: /gnu\.org\/licenses\/gpl-2\.0/i, spdx: 'GPL-2.0-only'},
  {pattern: /gnu\.org\/licenses\/lgpl-3\.0/i, spdx: 'LGPL-3.0-only'},
  {pattern: /gnu\.org\/licenses\/agpl-3\.0/i, spdx: 'AGPL-3.0-only'},
  {pattern: /mozilla\.org\/(?:en-US\/)?MPL\/2\.0/i, spdx: 'MPL-2.0'},
  {pattern: /unlicense\.org\/?/i, spdx: 'Unlicense'},
];

export function isValidSpdxLicense(value: string): boolean {
  return VALID_SPDX_IDS.has(value.trim());
}

/**
 * Validates an explicit SPDX license ID supplied via API/UI.
 * Empty/null clears the license (`null`); non-SPDX strings throw 400.
 */
export function validateSpdxLicense(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  if (!VALID_SPDX_IDS.has(trimmed)) {
    throw new DatasetError(
      `Invalid SPDX license identifier "${trimmed}". Select a valid SPDX ID (e.g., MIT, Apache-2.0, GPL-3.0-only, CC-BY-4.0).`,
      400,
      'INVALID_SPDX_LICENSE'
    );
  }
  return trimmed;
}

/**
 * Resolves a raw declared license string or canonical URL (e.g. `<link rel="license">`
 * or JSON-LD `license`) to an exact SPDX ID without guessing.
 */
export function normalizeToSpdxId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (VALID_SPDX_IDS.has(trimmed)) {
    return trimmed;
  }

  for (const entry of CANONICAL_URL_TO_SPDX) {
    const match = trimmed.match(entry.pattern);
    if (match) {
      if (entry.spdx === '$GROUP1' && match[1]) {
        const candidate = match[1].trim();
        if (VALID_SPDX_IDS.has(candidate)) return candidate;
      } else if (VALID_SPDX_IDS.has(entry.spdx)) {
        return entry.spdx;
      }
    }
  }

  return null;
}

export interface DetectedLicenseResult {
  sourceLicense: string | null;
  licenseSource: LicenseSource;
}

/**
 * Determines record license strictly in order:
 * 1. declared (HTML <link rel="license">, JSON-LD license, feed copyright/license tag, connector API)
 * 2. inferred (domain-level default from registry / SIR)
 * 3. manual (explicit user assignment)
 * 4. unknown (null — never guesses)
 */
export function detectRecordLicense(input: {
  declaredCandidates?: Array<unknown>;
  inferredCandidates?: Array<unknown>;
  manualLicense?: string | null;
}): DetectedLicenseResult {
  if (Array.isArray(input.declaredCandidates)) {
    for (const candidate of input.declaredCandidates) {
      const spdx = normalizeToSpdxId(candidate);
      if (spdx) {
        return {sourceLicense: spdx, licenseSource: 'declared'};
      }
    }
  }

  if (Array.isArray(input.inferredCandidates)) {
    for (const candidate of input.inferredCandidates) {
      const spdx = normalizeToSpdxId(candidate);
      if (spdx) {
        return {sourceLicense: spdx, licenseSource: 'inferred'};
      }
    }
  }

  if (input.manualLicense !== undefined && input.manualLicense !== null) {
    const spdx = normalizeToSpdxId(input.manualLicense);
    if (spdx) {
      return {sourceLicense: spdx, licenseSource: 'manual'};
    }
  }

  return {sourceLicense: null, licenseSource: 'unknown'};
}

export function summarizeDatasetLicenses(records: DatasetRecordRecord[]): DatasetLicenseSummary {
  const summary: DatasetLicenseSummary = {unknown: 0};
  for (const r of records) {
    if (r.sourceLicense && r.licenseSource !== 'unknown') {
      summary[r.sourceLicense] = (summary[r.sourceLicense] ?? 0) + 1;
    } else {
      summary.unknown += 1;
    }
  }
  return summary;
}
