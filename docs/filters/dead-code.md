# Filter System Dead Code Register (`docs/filters/dead-code.md`)

> Baseline verified on server `origin/main` (`16de9d36f220a49c620bc28a71204587ae1d15f5`) and mobile `origin/master` (`7d090e1a90b20c057d2182dea7fec04b629c9607`).
> Only symbols with **zero callers anywhere** (neither external nor internal) are listed under **Dead code**. Symbols used inside their own file only are listed under **Unexport only** so no live code is deleted. Live duplicate lists are listed under **Live duplicates to consolidate**.
> Note: `src/_parked/` in the mobile repo (Jobs and Transport, out of scope of this plan) is excluded on purpose, and **TASK 6** configures `knip` to ignore `src/_parked/` explicitly.

---

## 1. Server (`souqone/souqOneOm`)

### 1.1 Automated Unused-Export Scan Command & Raw Output
Scanned every non-spec, non-barrel `.ts` file under `apps/api/src/common/options`, `search`, `listings`, `buses`, `equipment`, `parts`, `operators`, and `services` against all `.ts` files in `apps/api/src`, `apps/api/scripts`, and `apps/api/test`:

```powershell
node -e "
const fs = require('fs');
const { execSync } = require('child_process');
const dirs = ['apps/api/src/common/options','apps/api/src/search','apps/api/src/listings','apps/api/src/buses','apps/api/src/equipment','apps/api/src/parts','apps/api/src/operators','apps/api/src/services'];
const allFiles = execSync('git ls-files apps/api/src apps/api/scripts apps/api/test', { encoding: 'utf8' }).trim().split(/\r?\n/).filter(f => f.endsWith('.ts'));
const corpus = allFiles.map(f => ({ f, text: fs.readFileSync(f, 'utf8') }));
const targetFiles = execSync('git ls-files ' + dirs.join(' '), { encoding: 'utf8' }).trim().split(/\r?\n/).filter(f => f.endsWith('.ts') && !f.endsWith('.spec.ts') && !f.endsWith('/index.ts'));
const rx = /^\s*export\s+(?:async\s+)?(?:const|function|class|enum|type|interface)\s+([A-Za-z_][A-Za-z0-9_]*)/gm;
const dead = [], unexportOnly = [];
for (const f of targetFiles) {
  const text = fs.readFileSync(f, 'utf8');
  let m;
  while ((m = rx.exec(text)) !== null) {
    const sym = m[1];
    const line = text.slice(0, m.index).split('\n').length;
    const wordRx = new RegExp('\\b' + sym + '\\b', 'g');
    const usedElsewhere = corpus.some(c => c.f !== f && c.f !== 'apps/api/src/common/options/index.ts' && new RegExp('\\b' + sym + '\\b').test(c.text));
    if (!usedElsewhere) {
      const selfMatches = (text.match(wordRx) || []).length;
      if (selfMatches <= 1) dead.push(f + ':' + line + ': ' + sym + ' (selfMatches=' + selfMatches + ')');
      else unexportOnly.push(f + ':' + line + ': ' + sym + ' (selfMatches=' + selfMatches + ')');
    }
  }
}
console.log('Scanned files:', targetFiles.length, 'Dead:', dead.length, 'UnexportOnly:', unexportOnly.length);
console.log('=== TRULY DEAD (0 callers anywhere) ===');
dead.forEach(x => console.log(x));
console.log('=== UNEXPORT ONLY (used inside own file only) ===');
unexportOnly.forEach(x => console.log(x));
"
```

Raw output (`Scanned files: 72`, `Total exports: 157`):
```text
=== TRULY DEAD (0 callers anywhere): 6 ===
apps/api/src/common/options/equipment-make.options.ts:16: EQUIPMENT_MAKE_OTHER (selfMatches=1)
apps/api/src/equipment/equipment-view-counter.service.ts:17: RecordEquipmentViewParams (selfMatches=1)
apps/api/src/equipment/equipment.utils.ts:8: MAX_IMAGES_PER_REQUEST (selfMatches=1)
apps/api/src/operators/dto/operator-presence.dto.ts:5: OperatorPresenceFields (selfMatches=1)
apps/api/src/operators/operator-view-counter.service.ts:17: RecordOperatorViewParams (selfMatches=1)
apps/api/src/search/search-visibility.ts:37: isSearchableIndex (selfMatches=1)

=== UNEXPORT ONLY (used inside own file only): 21 ===
apps/api/src/common/options/equipment-make.options.ts:1: EquipmentMakeOption (selfMatches=2)
apps/api/src/common/options/options-contract.builder.ts:22: OptionsContract (selfMatches=2)
apps/api/src/search/dto/search-query.dto.ts:9: SEARCH_CONDITION_VALUES (selfMatches=2)
apps/api/src/search/dto/search-query.dto.ts:13: SEARCH_VIEWS (selfMatches=3)
apps/api/src/search/reindex.standalone.ts:9: ReindexContext (selfMatches=3)
apps/api/src/search/search-documents.ts:16: SEARCH_SYNC_UPSERT (selfMatches=2)
apps/api/src/search/search-documents.ts:182: SEARCH_DOCUMENT_BUILDERS (selfMatches=2)
apps/api/src/search/search-drift-check.service.ts:10: DRIFT_CHECK_LOCK_KEY (selfMatches=3)
apps/api/src/search/search-drift-check.service.ts:12: DRIFT_CHECK_LOCK_TTL_SECONDS (selfMatches=2)
apps/api/src/search/search-drift-check.service.ts:21: DRIFT_TASK_WAIT_TIMEOUT_MS (selfMatches=2)
apps/api/src/search/search-drift-check.service.ts:23: DRIFT_MARKER_PREFIX (selfMatches=3)
apps/api/src/search/search-drift-check.service.ts:24: DRIFT_MARKER_TTL_SECONDS (selfMatches=2)
apps/api/src/search/search-drift-check.service.ts:26: IndexDrift (selfMatches=6)
apps/api/src/search/search-drift-check.service.ts:42: DriftCheckResult (selfMatches=5)
apps/api/src/search/search.service.ts:114: ListingTypeFilterConfig (selfMatches=3)
apps/api/src/search/search.service.ts:119: MakeFilterMode (selfMatches=2)
apps/api/src/search/search.service.ts:121: FilterSupport (selfMatches=3)
apps/api/src/search/synonyms.ts:6: BRAND_SYNONYMS (selfMatches=2)
apps/api/src/search/synonyms.ts:68: GENERAL_SYNONYMS (selfMatches=2)
apps/api/src/services/dto/create-service.dto.ts:23: IsGreaterThanOrEqualToConstraint (selfMatches=2)
apps/api/src/services/dto/create-service.dto.ts:41: IsGreaterThanOrEqualTo (selfMatches=2)
```

### 1.2 Server Dead Code (zero callers anywhere — delete in TASK 6)
1. `EQUIPMENT_MAKE_OTHER` (`apps/api/src/common/options/equipment-make.options.ts:16`)
2. `RecordEquipmentViewParams` (`apps/api/src/equipment/equipment-view-counter.service.ts:17`)
3. `MAX_IMAGES_PER_REQUEST` (`apps/api/src/equipment/equipment.utils.ts:8`)
4. `OperatorPresenceFields` (`apps/api/src/operators/dto/operator-presence.dto.ts:5`)
5. `RecordOperatorViewParams` (`apps/api/src/operators/operator-view-counter.service.ts:17`)
6. `isSearchableIndex` (`apps/api/src/search/search-visibility.ts:37`)

### 1.3 Server Unexport Only (used inside own file only — remove `export` keyword in TASK 6)
All 21 symbols listed in the `UNEXPORT ONLY` block of section 1.1 above.

### 1.4 Server Legacy Compatibility Shims (delete in TASK 1 / TASK 3a; verify gone in TASK 6)
1. **`BODY_TYPE_ALIASES`** in `apps/api/src/common/options/body-type.options.ts:14` (delete in **TASK 1**)
   - Grep proof:
     ```text
     $ git grep -n "BODY_TYPE_ALIASES" apps/api/src/
     apps/api/src/common/options/body-type.options.ts:14:export const BODY_TYPE_ALIASES: Record<string, BodyType> = {
     apps/api/src/common/options/options-contract.spec.ts:5:  BODY_TYPE_ALIASES,
     apps/api/src/listings/listings.service.ts:31:  BODY_TYPE_ALIASES,
     apps/api/src/listings/listings.service.ts:111:    const normalized = normalizeOption(value, BODY_TYPES, BODY_TYPE_ALIASES);
     ```
2. **Legacy `FREE -> null` cancellation mapping** in `apps/api/src/listings/listings.service.ts:141-142` (delete in **TASK 1**)
   - Grep proof:
     ```text
     $ git grep -n "FREE" apps/api/src/listings/listings.service.ts
     apps/api/src/listings/listings.service.ts:141:    // D9: legacy FREE policy is cleared to null (never aliased to FLEXIBLE, never 400 on edit)
     apps/api/src/listings/listings.service.ts:142:    if (value.trim().toUpperCase() === 'FREE') return null;
     ```
3. **Unused `isScrap` query parameter** in `apps/api/src/parts/dto/query-parts.dto.ts:41` and comment in `apps/api/src/parts/parts.service.ts:222` (delete in **TASK 1** — old builds are handled by the version gate)
   - Grep proof:
     ```text
     $ git grep -n "isScrap" apps/api/src/
     apps/api/src/parts/dto/query-parts.dto.ts:41:  isScrap?: string;
     apps/api/src/parts/parts.service.spec.ts:125:    it('findAll builds where.compatibleMakes = { hasSome: [name, "all"] } for make and ignores isScrap', async () => {
     apps/api/src/parts/parts.service.ts:222:    // Kept unapplied; isScrap in QueryPartsDto exists only so old app builds that still send it are not rejected
     ```
4. **`EQUIPMENT_LISTING_TYPE_MAP` & `toIndexListingType`** in `apps/api/src/search/search.service.ts:131,170` (delete in **TASK 3a** when `dealType` replaces `EquipmentListingType`)
   - **Verified gone (TASK 3b):** `git grep "EQUIPMENT_LISTING_TYPE_MAP\|toIndexListingType" apps/api/src apps/api/test` returns no matches.
   - Grep proof:
     ```text
     $ git grep -n "EQUIPMENT_LISTING_TYPE_MAP\|toIndexListingType" apps/api/src/
     apps/api/src/search/d-455-equipment-listingtype.spec.ts:1:import { SearchService, toIndexListingType } from './search.service';
     apps/api/src/search/search.service.ts:131:const EQUIPMENT_LISTING_TYPE_MAP: Record<string, string> = {
     apps/api/src/search/search.service.ts:170:export function toIndexListingType(indexName: IndexName, value: string): string {
     ```

---

## 2. Mobile App (`Mahmoud997s/souqoneapp`)

### 2.1 Dead Code (zero callers anywhere — delete in TASK 6)
1. **`HOW_IT_WORKS_STEPS`** in `src/constants/buses.ts:1`
   - Grep proof:
     ```text
     $ git grep -n -w "HOW_IT_WORKS_STEPS" -- src app ":!src/_parked/"
     src/constants/buses.ts:1:export const HOW_IT_WORKS_STEPS = [
     ```
2. **`WORKING_DAYS_OPTIONS`** in `src/constants/services.ts:64`
   - Grep proof:
     ```text
     $ git grep -n -w "WORKING_DAYS_OPTIONS" -- src app ":!src/_parked/"
     src/constants/services.ts:64:export const WORKING_DAYS_OPTIONS = [
     ```

### 2.2 Unexport Only (used inside own file only — remove `export` keyword in TASK 6; do NOT delete)
1. **`BODY_TYPE_LABELS`** in `src/constants/cars.ts:76` (used internally by `getCarBodyTypeLabel` on line 85)
   - Grep proof:
     ```text
     $ git grep -n -w "BODY_TYPE_LABELS" -- src app ":!src/_parked/"
     src/constants/cars.ts:76:export const BODY_TYPE_LABELS: Record<string, string> = Object.fromEntries(
     src/constants/cars.ts:80:/** Car body type code -> Arabic label (direct lookup in BODY_TYPE_LABELS). */
     src/constants/cars.ts:85:  return BODY_TYPE_LABELS[trimmed.toUpperCase()] ?? trimmed
     ```
2. **`CAR_COLOR_ALIASES`** in `src/constants/cars.ts:213` (used internally on line 245)
   - Grep proof:
     ```text
     $ git grep -n -w "CAR_COLOR_ALIASES" -- src app ":!src/_parked/"
     src/constants/cars.ts:213:export const CAR_COLOR_ALIASES: Record<string, string> = {
     src/constants/cars.ts:245:  const resolved = CAR_COLOR_ALIASES[key] ?? key
     ```
3. **`CAR_INTERIOR_MATERIALS`** in `src/constants/cars.ts:219` (used internally on line 260)
   - Grep proof:
     ```text
     $ git grep -n -w "CAR_INTERIOR_MATERIALS" -- src app ":!src/_parked/"
     src/constants/cars.ts:219:export const CAR_INTERIOR_MATERIALS: Record<string, string> = {
     src/constants/cars.ts:260:  const material = CAR_INTERIOR_MATERIALS[tokens[tokens.length - 1]]
     ```
4. **`parseLocationId`** in `src/utils/browse-filters/servicesBrowseFilters.ts:7` (used internally on lines 39 & 42)
   - Grep proof:
     ```text
     $ git grep -n -w "parseLocationId" -- src app ":!src/_parked/"
     src/utils/browse-filters/servicesBrowseFilters.ts:7:export function parseLocationId(val: unknown): number | undefined {
     src/utils/browse-filters/servicesBrowseFilters.ts:39:  const govId = parseLocationId(params.governorateId);
     src/utils/browse-filters/servicesBrowseFilters.ts:42:  const wilayaId = parseLocationId(params.wilayaId);
     ```

### 2.3 Live Duplicates to Consolidate (currently live — replace in assigned task, then remove duplicate)
1. **Duplicate `LISTING_TYPES`** in `src/constants/browseFilters.ts:28` (used by `app/cars/browse.tsx:32`) and `src/constants/filters.ts:29` (used by `src/components/filters/FilterBottomSheet.tsx:11`)
   - **Owner:** **TASK 4** (consolidate both onto contract `dealType` from `options-contract.json`, then delete the duplicate lists).
   - **Proving tests:** `src/__tests__/carsBrowseFilters.spec.ts` and `src/__tests__/browseFilters.spec.ts`.
   - Grep proof:
     ```text
     $ git grep -n "LISTING_TYPES" -- src/constants/browseFilters.ts src/constants/filters.ts app/cars/browse.tsx src/components/filters/FilterBottomSheet.tsx
     app/cars/browse.tsx:32:  LISTING_TYPES,
     src/components/filters/FilterBottomSheet.tsx:11:  LISTING_TYPES,
     src/constants/browseFilters.ts:28:export const LISTING_TYPES = [
     src/constants/filters.ts:29:export const LISTING_TYPES: FilterOption[] = toFilterOptions(CAR_LISTING_TYPES);
     ```
2. **`POPULAR_PART_MAKES`** in `src/constants/parts.ts:84` (currently live as a fallback in `src/utils/partMakes.ts:50`)
   - **Owner:** **TASK 6** (replace fallback once brands catalog resolution is proven sufficient across all part make paths, or keep if offline fallback is still required — evaluate and verify via `knip` + test).
   - **Proving test:** `src/utils/__tests__/partMakes.spec.ts`.
   - Grep proof:
     ```text
     $ git grep -n "POPULAR_PART_MAKES" -- src app ":!src/_parked/"
     src/constants/parts.ts:84:export const POPULAR_PART_MAKES = [
     src/utils/partMakes.ts:1:import { POPULAR_PART_MAKES } from '../constants/parts'
     src/utils/partMakes.ts:50:  const fromLocal = POPULAR_PART_MAKES.find((m) => m.id.toLowerCase() === lower)
     ```
