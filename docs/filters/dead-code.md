# Filter System Dead Code Register (`docs/filters/dead-code.md`)

> Baseline verified on server `origin/main` (`16de9d36f220a49c620bc28a71204587ae1d15f5`) and mobile `origin/master` (`7d090e1a90b20c057d2182dea7fec04b629c9607`).
> Only symbols with **zero callers anywhere** (neither external nor internal) are listed under **Dead code**. Symbols used inside their own file only are listed under **Unexport only** so no live code is deleted. Live duplicate lists are listed under **Live duplicates to consolidate**.
> Note: `src/_parked/` in the mobile repo (Jobs and Transport, out of scope of this plan) is excluded on purpose, and **TASK 6** configures `knip` to ignore `src/_parked/` explicitly.

---

## 1. Server (`souqone/souqOneOm`)

Cleared. Every symbol that this section listed is deleted, is no longer exported, or has a caller today, and the four legacy shims (`BODY_TYPE_ALIASES`, the `FREE` cancellation mapping, `isScrap`, `EQUIPMENT_LISTING_TYPE_MAP` with `toIndexListingType`) are gone from `apps/api/src`.

`knip` keeps it that way: the Quality job fails on any file, export or type in `apps/api` that nothing uses, or that only a test uses. The rules and the reason for each excluded path are in `knip.jsonc`.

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
