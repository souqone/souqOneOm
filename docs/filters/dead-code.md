# Filter System Dead Code Register (`docs/filters/dead-code.md`)

> Baseline verified on server `origin/main` (`16de9d36f220a49c620bc28a71204587ae1d15f5`) and mobile `origin/master` (`7d090e1a90b20c057d2182dea7fec04b629c9607`).
> Only symbols with **zero callers anywhere** (neither external nor internal) are listed under **Dead code**. Symbols used inside their own file only are listed under **Unexport only** so no live code is deleted. Live duplicate lists are listed under **Live duplicates to consolidate**.
> Note: `src/_parked/` in the mobile repo (Jobs and Transport, out of scope of this plan) is hidden, not dead: `knip` treats it as an entry point, so what it imports stays.

---

## 1. Server (`souqone/souqOneOm`)

Cleared. Every symbol that this section listed is deleted, is no longer exported, or has a caller today, and the four legacy shims (`BODY_TYPE_ALIASES`, the `FREE` cancellation mapping, `isScrap`, `EQUIPMENT_LISTING_TYPE_MAP` with `toIndexListingType`) are gone from `apps/api/src`.

`knip` keeps it that way: the Quality job fails on any file, export or type in `apps/api` that nothing uses, or that only a test uses. The rules and the reason for each excluded path are in `knip.jsonc`.

---

## 2. Mobile App (`Mahmoud997s/souqoneapp`)

Cleared in souqoneapp #409: the two dead symbols this section listed are deleted, and so is everything else in the app that nothing used.

`knip` keeps it that way: Mobile CI fails on any file, export or type that nothing uses, or that only a test uses. The rules and the reason for each excluded path are in that repository's `knip.jsonc`. An export used only inside its own file is allowed there, as it is on the server.

Still live, by choice:

- **`POPULAR_PART_MAKES`** in `src/constants/parts.ts` is the offline fallback of `src/utils/partMakes.ts`.
