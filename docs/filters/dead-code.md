# Filter System Dead Code Register (`docs/filters/dead-code.md`)

> Every item below was verified by `git grep` on server `origin/main` (`16de9d36f220a49c620bc28a71204587ae1d15f5`) and mobile `origin/master` (`7d090e1a90b20c057d2182dea7fec04b629c9607`).
> Unused items are scheduled for deletion in **TASK 6** (alongside adding `knip` CI enforcement in both repos); legacy compatibility items are deleted earlier in **TASK 1** / **TASK 3a** as noted.

---

## 1. Server (`souqone/souqOneOm`)

### 1.1 Unused exports (delete in TASK 6)
1. **`EQUIPMENT_MAKE_OTHER`** in `apps/api/src/common/options/equipment-make.options.ts:17`
   - Grep proof:
     ```text
     $ git grep -lw "EQUIPMENT_MAKE_OTHER" -- apps/api/src apps/api/scripts ":!apps/api/src/common/options/equipment-make.options.ts"
     (no output — 0 callers outside its own file)
     ```

### 1.2 Legacy compatibility shims & dead query params (delete in TASK 1 / TASK 3a, verify gone in TASK 6)
2. **`BODY_TYPE_ALIASES`** in `apps/api/src/common/options/body-type.options.ts:14` (delete in TASK 1)
   - Grep proof:
     ```text
     $ git grep -n "BODY_TYPE_ALIASES" apps/api/src/
     apps/api/src/common/options/body-type.options.ts:14:export const BODY_TYPE_ALIASES: Record<string, BodyType> = {
     apps/api/src/common/options/options-contract.spec.ts:5:  BODY_TYPE_ALIASES,
     apps/api/src/listings/listings.service.ts:31:  BODY_TYPE_ALIASES,
     apps/api/src/listings/listings.service.ts:111:    const normalized = normalizeOption(value, BODY_TYPES, BODY_TYPE_ALIASES);
     ```
3. **Legacy `FREE -> null` cancellation mapping** in `apps/api/src/listings/listings.service.ts:141-142` (delete in TASK 1)
   - Grep proof:
     ```text
     $ git grep -n "FREE" apps/api/src/listings/listings.service.ts
     apps/api/src/listings/listings.service.ts:141:    // D9: legacy FREE policy is cleared to null (never aliased to FLEXIBLE, never 400 on edit)
     apps/api/src/listings/listings.service.ts:142:    if (value.trim().toUpperCase() === 'FREE') return null;
     ```
4. **Unused `isScrap` query parameter** in `apps/api/src/parts/dto/query-parts.dto.ts:41` and comment in `apps/api/src/parts/parts.service.ts:222` (delete in TASK 1 — old builds are handled by the version gate)
   - Grep proof:
     ```text
     $ git grep -n "isScrap" apps/api/src/
     apps/api/src/parts/dto/query-parts.dto.ts:41:  isScrap?: string;
     apps/api/src/parts/parts.service.spec.ts:125:    it('findAll builds where.compatibleMakes = { hasSome: [name, "all"] } for make and ignores isScrap', async () => {
     apps/api/src/parts/parts.service.ts:222:    // Kept unapplied; isScrap in QueryPartsDto exists only so old app builds that still send it are not rejected
     ```
5. **`EQUIPMENT_LISTING_TYPE_MAP` & `toIndexListingType`** in `apps/api/src/search/search.service.ts:131,170` (delete in TASK 3a when `dealType` replaces `EquipmentListingType`)
   - Grep proof:
     ```text
     $ git grep -n "EQUIPMENT_LISTING_TYPE_MAP\|toIndexListingType" apps/api/src/
     apps/api/src/search/d-455-equipment-listingtype.spec.ts:1:import { SearchService, toIndexListingType } from './search.service';
     apps/api/src/search/search.service.ts:131:const EQUIPMENT_LISTING_TYPE_MAP: Record<string, string> = {
     apps/api/src/search/search.service.ts:170:export function toIndexListingType(indexName: IndexName, value: string): string {
     ```

---

## 2. Mobile App (`Mahmoud997s/souqoneapp`)

### 2.1 Unused exports in filter constants & helpers (delete in TASK 6)
1. **`BODY_TYPE_LABELS`** export in `src/constants/cars.ts:76` (only used internally by `getCarBodyTypeLabel` in the same file; unexport or remove unused export in TASK 6)
   - Grep proof:
     ```text
     $ git grep -lw "BODY_TYPE_LABELS" -- src app ":!src/constants/cars.ts" ":!src/_parked/"
     (no output)
     ```
2. **`CAR_COLOR_ALIASES`** export in `src/constants/cars.ts:213` (internal to `cars.ts`; zero external callers)
   - Grep proof:
     ```text
     $ git grep -lw "CAR_COLOR_ALIASES" -- src app ":!src/constants/cars.ts" ":!src/_parked/"
     (no output)
     ```
3. **`CAR_INTERIOR_MATERIALS`** export in `src/constants/cars.ts:219` (internal to `cars.ts`; zero external callers)
   - Grep proof:
     ```text
     $ git grep -lw "CAR_INTERIOR_MATERIALS" -- src app ":!src/constants/cars.ts" ":!src/_parked/"
     (no output)
     ```
4. **`HOW_IT_WORKS_STEPS`** in `src/constants/buses.ts:1` (completely unused across `src/` and `app/`)
   - Grep proof:
     ```text
     $ git grep -lw "HOW_IT_WORKS_STEPS" -- src app ":!src/constants/buses.ts" ":!src/_parked/"
     (no output)
     ```
5. **`WORKING_DAYS_OPTIONS`** in `src/constants/services.ts:64` (completely unused across `src/` and `app/`)
   - Grep proof:
     ```text
     $ git grep -lw "WORKING_DAYS_OPTIONS" -- src app ":!src/constants/services.ts" ":!src/_parked/"
     (no output)
     ```
6. **`parseLocationId`** export in `src/utils/browse-filters/servicesBrowseFilters.ts:7` (only used internally in the same file; zero external callers)
   - Grep proof:
     ```text
     $ git grep -lw "parseLocationId" -- src app ":!src/utils/browse-filters/servicesBrowseFilters.ts" ":!src/_parked/"
     (no output)
     ```

### 2.2 Duplicate / legacy option lists to consolidate and remove (TASK 2 / TASK 4 / TASK 6)
7. **Duplicate `LISTING_TYPES`** in `src/constants/browseFilters.ts:28` vs `src/constants/filters.ts:29` (both duplicate `CAR_LISTING_TYPES` from `src/constants/cars.ts`; consolidate onto contract `dealType` in TASK 4 and remove duplicate in TASK 6)
   - Grep proof:
     ```text
     $ git grep -n "LISTING_TYPES" -- src/constants/browseFilters.ts src/constants/filters.ts app/cars/browse.tsx src/components/filters/FilterBottomSheet.tsx
     app/cars/browse.tsx:32:  LISTING_TYPES,
     src/components/filters/FilterBottomSheet.tsx:11:  LISTING_TYPES,
     src/constants/browseFilters.ts:28:export const LISTING_TYPES = [
     src/constants/filters.ts:29:export const LISTING_TYPES: FilterOption[] = toFilterOptions(CAR_LISTING_TYPES);
     ```
8. **`POPULAR_PART_MAKES`** fallback list in `src/constants/parts.ts:84` (used only as a local fallback in `src/utils/partMakes.ts:50`; evaluate and remove in TASK 6 once `knip` & contract audit confirm all part makes resolve from the cached brands catalog)
   - Grep proof:
     ```text
     $ git grep -n "POPULAR_PART_MAKES" -- src app
     src/constants/parts.ts:84:export const POPULAR_PART_MAKES = [
     src/utils/partMakes.ts:1:import { POPULAR_PART_MAKES } from '../constants/parts'
     src/utils/partMakes.ts:50:  const fromLocal = POPULAR_PART_MAKES.find((m) => m.id.toLowerCase() === lower)
     ```
