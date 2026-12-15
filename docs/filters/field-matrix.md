# Filter System Field Matrix (`docs/filters/field-matrix.md`)

> Baseline verified on server `origin/main` (`16de9d36f220a49c620bc28a71204587ae1d15f5`) and mobile `origin/master` (`7d090e1a90b20c057d2182dea7fec04b629c9607`).
> Each cell names the task (`T1`–`T7`) that owns the change and the test suite that verifies it. `N/A` means the field does not exist in that surface.

## Legend
- **T1**: Server final contract, strict validation, version gate (`MIN_CLIENT_CONTRACT=2`), Meilisearch CI + chain tests (`apps/api/test/chain/`).
- **T2**: App contract sync + SHA-256 CI check + update screen (`CLIENT_CONTRACT_VERSION=2`) + draft sanitization.
- **T3a / T3b**: Server `dealType` + `hasContract` expand migration (T3a, `MIN_CLIENT_CONTRACT=3`) and drop old columns/enums/triggers (T3b).
- **T4**: App `dealType` + `hasContract` everywhere (`CLIENT_CONTRACT_VERSION=3`).
- **T5**: Search on the contract (all contract filters filterable in Meilisearch, in-section text search via Meilisearch, app `searchTypes.ts`).
- **T6**: Dead code removal + `knip` CI gate in both repos.
- **T7**: Final full-chain proof + `how-to-add-a-filter.md` + debt register + `wipe-test-listings.ts`.

---

## 1. Shared / Cross-Section Fields

| Field | Wizard | Create DTO | DB (`schema.prisma`) | Search Index (Meili) | Home Feed (`feed_items`) | Browse & Quick Filters | Cards | Detail | Edit Prefill | Update DTO | My Listings | Favorites | Chat Card (`ListingBanner`) | Share / Routes | Notifications |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `dealType` (`SALE`, `RENTAL`, `WANTED`) | Cars: T4 (`CarStep1`), Buses: T4 (`BusStep1`), Equipment: T4 (`EquipmentStep1`), Parts: T4 (`PartStep1`) — wizard payload specs | T3a (`CreateListingDto`, `CreateBusListingDto`, `CreateEquipmentListingDto`, `CreatePartDto`) — chain tests | T3a expand (`Listing.dealType @map("listingType")`, `BusListing.dealType`, `EquipmentListing.dealType`, `SparePart.dealType`); T3b drop old cols/enums — T3a migration spec | T3a/T5 (`listings`, `buses`, `equipment`, `parts` `filterableAttributes` = `dealType`) — T5 chain test | T3a (`feed-projection.service.ts`, `home-feed.constants.ts`) — feed unit + T3a chain | T4 (`carsBrowseFilters`, `busesBrowseFilters`, `equipmentBrowseFilters`, `partsBrowseFilters`, `quickFilterDropdown`) — browse filter specs | T4 (`CarCard`, `BusCard`, `EquipmentCard`, `PartCard`, mappers) — card mapper specs | T4 (`mapCarDetail`, `mapBusDetail`, `mapEquipmentDetail`, `mapPartDetail`) — detail specs | T4 (`carListingToFormData`, `busListingToFormData`, `equipmentWizardStore.initEditMode`, `partWizardStore`) — edit specs | T3a (`Update*Dto`) — T3a chain | T4 (`my-listings` tabs/badges) — owner card specs | T4 (`favorites` cards) — favorite card specs | T4 (`ListingBanner`, `d523ChatEntityCard`) — chat card specs | T4 (route params `type`/`dealType`, `shareConfig`) — route specs | N/A (ID/title only) |
| `governorateId` / `wilayaId` | All 6 sections (`GovernorateWilayaSelect`) — wizard specs | All 6 `Create*Dto` — T1 chain | All 6 models (`governorateId`, `wilayaId`) | All 6 indexes (`governorateId`, `wilayaId` filterable) — T5 chain + wilaya flaky fix | All 6 sections (`governorateRef`, `wilayaRef`) — feed specs | All 6 browse screens + `useTopCities` — browse & topCities specs | All 6 cards (`cardLocationOneFunction`) — location specs | All 6 detail mappers (`mapDetailLocation`) — detail specs | All 6 edit loaders — edit specs | All 6 `Update*Dto` — T1 chain | All 6 owner cards | All 6 favorite cards | `ListingBanner` (`chatBannerWilayaOnly.spec.ts`) | Deep link IDs only | N/A |
| `price` / `minPrice` / `maxPrice` (and `priceFrom`, `dailyRate`) | All 6 sections — wizard specs | All 6 `Create*Dto` — T1 chain | `price` / `dailyPrice` / `priceFrom` / `dailyRate` | All 6 indexes (`FILTER_SUPPORT.*.priceField`) — T5 chain | Feed ranking & card price — feed specs | All 6 browse & quick filters — browse specs | All 6 cards (`cardPriceFormat`, `cardVehiclePrice`, `cardPartServicePrice`) | All 6 detail mappers — detail specs | All 6 edit loaders | All 6 `Update*Dto` — T1 chain | Owner cards | Favorite cards | Chat banner price | N/A | N/A |
| `condition` / `conditions` (`itemCondition`: `NEW`, `USED`, `LIKE_NEW`, `GOOD`, `FAIR`, `POOR`) | Cars (`CarStep3`), Equipment (`EquipmentStep3`) — T2 wizard specs | `CreateListingDto`, `CreateEquipmentListingDto` — T1 strict validation + chain | `Listing.condition`, `EquipmentListing.condition` (`ItemCondition`) | `listings`, `equipment` (`condition` filterable) — T5 chain | Cars & Equipment feed items | `buildConditionParams` (`src/constants/options/conditions.ts`) — T2/T4 browse specs | `CarCard`, `EquipmentCard` — card specs | `mapCarDetail`, `mapEquipmentDetail` — detail specs | `carListingToFormData`, `equipmentWizardStore` — edit specs | `UpdateListingDto`, `UpdateEquipmentListingDto` — T1 chain | Owner cards | Favorite cards | `ListingBanner` (`getSectionConditionLabel`) | Browse route `type=used` | N/A |
| `X-Client-Contract` & `/app/config` (`minClientContract`) | N/A | Gated on all 6 create routes (T1: 426 if missing or `< MIN`) — T1 chain | N/A (env/config `MIN_CLIENT_CONTRACT`) | Gated on `/search` (T1: 426) — T1 chain | Not gated | Gated on all 6 list/browse routes (T1: 426) — T1 chain; App client sends header on every request (T2) | N/A | Not gated | N/A | Gated on all 6 update routes (T1: 426) — T1 chain | Not gated | Not gated | Not gated | App launch gate (`_layout.tsx` -> blocking update screen, T2) | N/A |

---

## 2. Cars (`listings`) Filter Fields

| Field | Wizard | Create DTO | DB (`Listing`) | Search Index (`listings`) | Home Feed | Browse & Quick Filters | Cards | Detail | Edit Prefill | Update DTO | My Listings | Favorites | Chat Card | Share / Routes | Notifications |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `bodyType` (`SEDAN`, `SUV`, `HATCHBACK`, `COUPE`, `TRUCK`, `VAN`, `WAGON` — `CONVERTIBLE` removed in T1) | `CarStep3Details` — T2 wizard spec | `CreateListingDto` (T1 strict contract, no `BODY_TYPE_ALIASES`, no `CONVERTIBLE`) — T1 chain | `Listing.bodyType` (T1 cleanup migration: `CONVERTIBLE -> null`) | T5 (`bodyType` added to `filterableAttributes`) — T5 chain | `feed_items` | `CarsVisualFilters`, `FilterBottomSheet`, `quickFilterDropdown`, `app/cars/browse.tsx` (T2: `كشف` removed everywhere) — T2 specs | `CarCard` | `carFieldRegistry` (`getCarBodyTypeLabel`) — T2 detail spec | `carListingToFormData` — T2 edit spec | `UpdateListingDto` (T1 strict) — T1 chain | N/A | N/A | N/A | Browse filter param | N/A |
| `driveType` (`FWD`, `RWD`, `AWD`, `4WD`) | `CarStep3Details` — T2 wizard spec | `CreateListingDto` (T1 strict) — T1 chain | `Listing.driveType` | T5 (`driveType` filterable if in contract) — T5 chain | N/A | `FilterBottomSheet` / `carsBrowseFilters` — T2 specs | N/A | `carFieldRegistry` (`DRIVE_TYPE_LABELS`) — detail spec | `carListingToFormData` — edit spec | `UpdateListingDto` (T1 strict) — T1 chain | N/A | N/A | N/A | N/A | N/A |
| `fuelType` (`PETROL`, `DIESEL`, `HYBRID`, `ELECTRIC`) | `CarStep3Details` — T2 wizard spec | `CreateListingDto` (T1 strict) — T1 chain | `Listing.fuelType` (`FuelType`) | `listings` (`fuelType` filterable) — T5 chain | `feed_items` | `FilterBottomSheet` / `carsBrowseFilters` | `CarCard` (`FUEL_TYPE_LABELS`) | `mapCarDetail`, `carFieldRegistry` | `carListingToFormData` | `UpdateListingDto` — T1 chain | Owner card | Favorite card | N/A | N/A | N/A |
| `transmission` (`AUTOMATIC`, `MANUAL`) | `CarStep3Details` — T2 wizard spec | `CreateListingDto` (T1 strict) — T1 chain | `Listing.transmission` (`Transmission`) | `listings` (`transmission` filterable) — T5 chain | `feed_items` | `FilterBottomSheet` / `carsBrowseFilters` | `CarCard` (`TRANSMISSION_LABELS`) | `mapCarDetail`, `carFieldRegistry` | `carListingToFormData` | `UpdateListingDto` — T1 chain | Owner card | Favorite card | N/A | N/A | N/A |
| `cancellationPolicy` (`FLEXIBLE`, `MODERATE`, `STRICT`) | `CarStep4` (rental) — T2 wizard spec | `CreateListingDto` (T1 strict; `FREE -> null` mapping deleted) — T1 chain | `Listing.cancellationPolicy` | N/A | N/A | N/A | N/A | `mapCarDetail`, `carFieldRegistry` (`CANCELLATION_POLICY_LABELS`) | `carListingToFormData` | `UpdateListingDto` (T1 strict) — T1 chain | N/A | N/A | N/A | N/A | N/A |
| `make` / `model` / `year` | `CarStep2` / `CarStep3` | `CreateListingDto` (`brandId`, `carModelId`, `year`) | `Listing.make`, `model`, `year` | `listings` (`make`, `model`, `year` filterable) — T5 chain | `feed_items` (`subKey`/`modelKey`) | `CarsVisualFilters`, `FilterBottomSheet`, `quickFilterDropdown` | `CarCard` | `mapCarDetail` | `carListingToFormData` | `UpdateListingDto` | Owner card | Favorite card | Chat banner | N/A | N/A |

---

## 3. Buses (`buses`) Filter Fields

| Field | Wizard | Create DTO | DB (`BusListing`) | Search Index (`buses`) | Home Feed | Browse & Quick Filters | Cards | Detail | Edit Prefill | Update DTO | My Listings | Favorites | Chat Card | Share / Routes | Notifications |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `hasContract` (`boolean`, default `false`) | `BusStep1` / `BusStep3` (T4) — T4 wizard spec | `CreateBusListingDto` (T3a, `ValidateIf` contract fields on `hasContract === true`) — T3a chain | `BusListing.hasContract` (T3a expand, filled from `BUS_SALE_WITH_CONTRACT`) | T3a/T5 (`hasContract` filterable) — T5 chain | `feed_items` (T3a) | `busesBrowseFilters` / `BusFilterBottomSheet` (T4) — T4 spec | `BusCard` (T4) | `mapBusDetail` (T4) | `busListingToFormData` (T4) | `UpdateBusListingDto` (T3a) — T3a chain | Owner card (T4) | Favorite card (T4) | `ListingBanner` (T4) | N/A | N/A |
| `busType` / `capacity` / `make` | `BusStep2`/`BusStep3` — wizard specs | `CreateBusListingDto` — T1/T3a chain | `BusListing.busType`, `capacity`, `make` | `buses` (`busType`, `capacity`, `make` filterable) — T5 chain | `feed_items` | `BusesVisualFilters`, `BusFilterBottomSheet`, `quickFilterDropdown` | `BusCard` | `mapBusDetail` | `busListingToFormData` | `UpdateBusListingDto` | Owner card | Favorite card | Chat banner | N/A | N/A |

---

## 4. Equipment (`equipment`) Filter Fields

| Field | Wizard | Create DTO | DB (`EquipmentListing`) | Search Index (`equipment`) | Home Feed | Browse & Quick Filters | Cards | Detail | Edit Prefill | Update DTO | My Listings | Favorites | Chat Card | Share / Routes | Notifications |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `equipmentType` (`EquipmentType` enum) | `EquipmentStep1` — T2 wizard spec | `CreateEquipmentListingDto` — T1 chain | `EquipmentListing.equipmentType` | `equipment` (`equipmentType` filterable) — T5 chain | `feed_items` | `EquipmentVisualFilters`, `EquipmentFilterBottomSheet`, `equipmentBrowseFilters` | `EquipmentCard` | `mapEquipmentDetail` | `equipmentWizardStore.initEditMode` | `UpdateEquipmentListingDto` — T1 chain | Owner card | Favorite card | Chat banner | Route param `equipmentType` | N/A |
| `make` (`equipmentMake` contract keys + `'أخرى'`) | `EquipmentStep3Details` (`WizardSelectField` + custom input) — T2/T4 specs | `CreateEquipmentListingDto` (T1 strict contract/custom, no alias table) — T1 chain | `EquipmentListing.make` | `equipment` (`make` filterable, T5 replaces `contains` query) — T5 chain | `feed_items` | `EquipmentVisualFilters` (`EQUIPMENT_MAKES`), `equipmentBrowseFilters` | `EquipmentCard` | `mapEquipmentDetail` (`getEquipmentMakeLabel`) | `equipmentWizardStore.initEditMode` | `UpdateEquipmentListingDto` — T1 chain | Owner card | Favorite card | N/A | N/A | N/A |

---

## 5. Spare Parts (`parts`) Filter Fields

| Field | Wizard | Create DTO | DB (`SparePart`) | Search Index (`parts`) | Home Feed | Browse & Quick Filters | Cards | Detail | Edit Prefill | Update DTO | My Listings | Favorites | Chat Card | Share / Routes | Notifications |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `compatibleMakes` (`Brand.name[]` or `['all']`) | `PartStep4Compatibility` — wizard spec | `CreatePartDto` (`PartMakesNormalizer`) — T1 chain | `SparePart.compatibleMakes` | `parts` (`compatibleMakes` filterable) — T5 chain | `feed_items` | `PartsVisualFilters`, `PartsFilterBottomSheet`, `partsBrowseFilters` | `PartCard` (`resolveMakeLabel`) | `mapPartDetail` | `partWizardStore` | `UpdatePartDto` — T1 chain | Owner card | Favorite card | N/A | N/A | N/A |
| `partCategory` (`PartCategory` enum) | `PartStep1` — T2 wizard spec | `CreatePartDto` — T1 chain | `SparePart.partCategory` | `parts` (`partCategory` filterable) — T5 chain | `feed_items` | `PartsVisualFilters`, `PartsFilterBottomSheet`, `partsBrowseFilters` | `PartCard` | `mapPartDetail` | `partWizardStore` | `UpdatePartDto` — T1 chain | Owner card | Favorite card | Chat banner | Route param | N/A |
| `condition` (`PartCondition`: `NEW`, `USED`, `REFURBISHED`) | `PartStep2` — T2 wizard spec | `CreatePartDto` — T1 chain | `SparePart.condition` | `parts` (`condition` filterable) — T5 chain | `feed_items` | `PartsFilterBottomSheet`, `partsBrowseFilters` | `PartCard` | `mapPartDetail` | `partWizardStore` | `UpdatePartDto` — T1 chain | Owner card | Favorite card | `ListingBanner` | N/A | N/A |

---

## 6. Operators (`operators`) Filter Fields

| Field | Wizard | Create DTO | DB (`OperatorListing`) | Search Index (`operators`) | Home Feed | Browse & Quick Filters | Cards | Detail | Edit Prefill | Update DTO | My Listings | Favorites | Chat Card | Share / Routes | Notifications |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `operatorType` (`OperatorType` enum) | Operator wizard — T2 wizard spec | `CreateOperatorListingDto` — T1 chain | `OperatorListing.operatorType` | `operators` (`operatorType` filterable) — T5 chain | `feed_items` | `OperatorsFilterBottomSheet`, `operatorsBrowseFilters` | `OperatorCard` | `mapOperatorDetail` | Operator edit loader | `UpdateOperatorListingDto` — T1 chain | Owner card | Favorite card | Chat banner | Route param | N/A |
| `equipmentTypes` / `equipmentType` (`EquipmentType[]`) | Operator wizard — T2 wizard spec | `CreateOperatorListingDto` — T1 chain | `OperatorListing.equipmentTypes` | T5 (`equipmentTypes` filterable) — T5 chain | `feed_items` | `OperatorsFilterBottomSheet`, `operatorsBrowseFilters` | `OperatorCard` | `mapOperatorDetail` | Operator edit loader | `UpdateOperatorListingDto` — T1 chain | Owner card | Favorite card | N/A | N/A | N/A |
| `isPriceNegotiable` (`boolean`) | Operator wizard | `CreateOperatorListingDto` — T1 chain | `OperatorListing.isPriceNegotiable` | T5 (`isPriceNegotiable` filterable) — T5 chain | N/A | `OperatorsFilterBottomSheet`, `operatorsBrowseFilters` | `OperatorCard` | `mapOperatorDetail` | Operator edit loader | `UpdateOperatorListingDto` — T1 chain | N/A | N/A | N/A | N/A | N/A |

---

## 7. Services (`services`) Filter Fields

| Field | Wizard | Create DTO | DB (`CarService`) | Search Index (`services`) | Home Feed | Browse & Quick Filters | Cards | Detail | Edit Prefill | Update DTO | My Listings | Favorites | Chat Card | Share / Routes | Notifications |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `serviceType` (`ServiceType` enum) | Service wizard — T2 wizard spec | `CreateServiceDto` — T1 chain | `CarService.serviceType` | `services` (`serviceType` filterable) — T5 chain | `feed_items` | `ServicesVisualFilters`, `ServicesFilterBottomSheet`, `servicesBrowseFilters` | `ServiceCard` | `mapServiceDetail` | Service edit loader | `UpdateServiceDto` — T1 chain | Owner card | Favorite card | Chat banner | Route param | N/A |
| `specializations` (T1: stable English keys + Arabic labels per `serviceType`) | Service wizard (T2: sends keys, shows Arabic labels) — T2 wizard spec | `CreateServiceDto` (T1 strict contract keys) — T1 chain | `CarService.specializations` (T1 cleanup migration: Arabic -> keys) | T5 (`specializations` filterable) — T5 chain | `feed_items` | `ServicesFilterBottomSheet`, `quickFilterDropdown`, `servicesBrowseFilters` (T2) | `ServiceCard` (T2) | `mapServiceDetail` (T2) | Service edit loader (T2) | `UpdateServiceDto` (T1 strict) — T1 chain | Owner card | Favorite card | N/A | N/A | N/A |
| `providerType` / `isHomeService` / `isOpenNow` | Service wizard | `CreateServiceDto` — T1 chain | `CarService.providerType`, `isHomeService`, `workingHours*`, `workingDays` | `services` (`providerType`, `isHomeService` filterable) — T5 chain | `feed_items` | `ServicesFilterBottomSheet`, `servicesBrowseFilters` | `ServiceCard` | `mapServiceDetail` | Service edit loader | `UpdateServiceDto` — T1 chain | Owner card | Favorite card | N/A | N/A | N/A |
