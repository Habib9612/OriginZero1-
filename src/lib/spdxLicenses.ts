/**
 * Canonical SPDX license identifiers for dataset record attribution in Model Studio.
 */
export interface SpdxLicenseOption {
  id: string;
  name: string;
}

export const SPDX_LICENSE_OPTIONS: readonly SpdxLicenseOption[] = [
  { id: 'MIT', name: 'MIT License' },
  { id: 'Apache-2.0', name: 'Apache License 2.0' },
  { id: 'BSD-2-Clause', name: 'BSD 2-Clause "Simplified" License' },
  { id: 'BSD-3-Clause', name: 'BSD 3-Clause "New" or "Revised" License' },
  { id: 'ISC', name: 'ISC License' },
  { id: '0BSD', name: 'BSD Zero Clause License' },
  { id: 'Unlicense', name: 'The Unlicense' },
  { id: 'GPL-2.0-only', name: 'GNU General Public License v2.0 only' },
  { id: 'GPL-2.0-or-later', name: 'GNU General Public License v2.0 or later' },
  { id: 'GPL-3.0-only', name: 'GNU General Public License v3.0 only' },
  { id: 'GPL-3.0-or-later', name: 'GNU General Public License v3.0 or later' },
  { id: 'LGPL-2.1-only', name: 'GNU Lesser General Public License v2.1 only' },
  { id: 'LGPL-3.0-only', name: 'GNU Lesser General Public License v3.0 only' },
  { id: 'AGPL-3.0-only', name: 'GNU Affero General Public License v3.0 only' },
  { id: 'MPL-2.0', name: 'Mozilla Public License 2.0' },
  { id: 'EPL-2.0', name: 'Eclipse Public License 2.0' },
  { id: 'BSL-1.0', name: 'Boost Software License 1.0' },
  { id: 'CC0-1.0', name: 'Creative Commons Zero v1.0 Universal' },
  { id: 'CC-BY-3.0', name: 'Creative Commons Attribution 3.0 Unported' },
  { id: 'CC-BY-4.0', name: 'Creative Commons Attribution 4.0 International' },
  { id: 'CC-BY-SA-3.0', name: 'Creative Commons Attribution Share Alike 3.0 Unported' },
  { id: 'CC-BY-SA-4.0', name: 'Creative Commons Attribution Share Alike 4.0 International' },
  { id: 'CC-BY-NC-4.0', name: 'Creative Commons Attribution Non Commercial 4.0 International' },
  { id: 'CC-BY-NC-SA-4.0', name: 'Creative Commons Attribution Non Commercial Share Alike 4.0 International' },
  { id: 'CC-BY-ND-4.0', name: 'Creative Commons Attribution No Derivatives 4.0 International' },
  { id: 'ODbL-1.0', name: 'Open Data Commons Open Database License v1.0' },
  { id: 'ODC-By-1.0', name: 'Open Data Commons Attribution License v1.0' },
  { id: 'PDDL-1.0', name: 'Open Data Commons Public Domain Dedication and License v1.0' },
];
