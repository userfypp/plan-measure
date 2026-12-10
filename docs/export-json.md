# JSON data export

**Export → Format → JSON data** downloads `<PDF name>-data.json` as UTF-8 JSON. This is a public data contract for analysis and integrations, with its own schema: version `1` by default, or version `2` when any Takeoff summary is selected, version `3` when Count markers are present, version `4` when any rectangle or ellipse is present, version `5` when any revision cloud is present, version `6` when any classification value has a derived quantity or price, version `7` when any Count item has a name, version `8` when any classification rate has a waste percentage or slope factor, or version `9` when any polygon has cutouts. Recoverable `.planmeasure` project files use a separate format; this JSON does not embed the PDF or restore the application workspace. The other formats are described under [Exports](user-guide.md#exports) in the user guide.

All pages, calibrations, measurements (including hidden measurements), and classification dimensions and values (including archived entries) are included. CSV column preferences and display units do not affect JSON. Numbers retain JavaScript's full numeric precision without display rounding. Strings, including notes, Unicode and formula-like text, are preserved exactly.

## Schema version 1

| Field                   | Contents                                                                                                                                                                     |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schemaVersion`         | Integer `1`; independent of the saved session schema.                                                                                                                        |
| `pdf`                   | `{name: string, size: number, lastModified: number}`: source PDF name, byte size and modification time in milliseconds since the Unix epoch. No PDF blob.                    |
| `pageCount`             | Positive integer number of PDF pages.                                                                                                                                        |
| `coordinateSystem`      | `{space: "pdf-page", rotation: "intrinsic", logicalScale: 1, units: "page-unit", xAxis: "right", yAxis: "down"}`. Applies to every calibration point and measurement vertex. |
| `pages`                 | Array of every page in ascending order, with one-based `pageNumber`, `pageLabel`, `calibrations` and `measurements`. Uninitialized pages have empty arrays.                  |
| `classificationCatalog` | `{dimensions: [...]}` with every dimension and value, in catalog order.                                                                                                      |

`pageLabel` is a string resolved from the custom page label first, then the PDF's page label, then `""` when neither exists.

Points are `{x: number, y: number}` in the stable PDF page coordinate system produced using the page's intrinsic rotation at logical scale 1. X increases rightward and Y downward. These page units are neither screen pixels nor physical millimetres. Zoom, pan, device pixel ratio and temporary viewer rotation are excluded.

Each calibration has `id`, `name`, `mode`, `mmPerPageUnitX` and `mmPerPageUnitY`. In `uniform` mode it also has `start`, `end` and `referenceDistanceMm`, and both scale factors are equal. In `xy` mode it instead has `xReference` and `yReference`, each containing `start`, `end` and `referenceDistanceMm`. X/Y correction applies independently to the two axes; it does not model skew or perspective. Calibration IDs are unique within their page.

Each measurement has:

- `id`, `name`, `type` (`"line"`, `"polyline"`, `"polygon"`, and from schema version 4 `"rectangle"`, `"ellipse"` or `"cloud"`), and `visible` (boolean).
- `color` (only on `"cloud"` measurements with a custom color, from schema version 4): the review color as `#rrggbb`. When absent, the cloud uses the default review red `#d92d20`.
- `note` (string, or `null` when absent), `calibrationId` (the calibration used for this measurement on its page), `points` (ordered vertices) and `classificationValueIds` (assigned catalog value IDs).
- `lengthMm`, `perimeterMm` and `areaMm2`. Lines and polylines have a numeric length and `null` perimeter and area. Polygons, rectangles and ellipses have `null` length and numeric perimeter and area; clouds follow the same rule only when they are measured (see schema version 5). Applicable zero results remain numeric zero. Results use the measurement's own calibration and canonical millimetres or square millimetres.

Measurement IDs are unique across all pages. A closed ring (polygon, rectangle, ellipse, cloud) closes implicitly; its last vertex does not repeat its first vertex. A rectangle has four axis-aligned corners in order. An ellipse stores the four corners of its axis-aligned bounding box, and its perimeter (Ramanujan approximation) and area are computed from the semi-axes scaled by the X and Y calibration. A cloud stores its control polygon, and its perimeter and area are those of that polygon, not of the scalloped outline. Each classification dimension has `id`, `name`, `archived` and `values`; each value has `id`, `name` and `archived`. Dimension and value IDs are unique across the catalog. Assigned value IDs resolve to their containing dimensions, with at most one assigned value per dimension. Archived dimensions and values retain their IDs and assignments.

For example, one exported line within `pages[0].measurements` can be:

```json
{
  "id": "measurement-1",
  "name": "Wall",
  "note": null,
  "type": "line",
  "visible": false,
  "calibrationId": "scale-1",
  "points": [
    { "x": 0, "y": 0 },
    { "x": 3, "y": 4 }
  ],
  "classificationValueIds": ["value-1"],
  "lengthMm": 10,
  "perimeterMm": null,
  "areaMm2": null
}
```

Export fails when geometry or calibration is invalid, required references are missing or ambiguous, page numbering is inconsistent, or any exported number or derived quantity is nonfinite (`NaN` or infinity). Invalid numeric values are never silently converted to JSON `null`. Empty measurement collections are valid; JSON can export a document's calibrations and classification catalog without any measurements.

## Schema version 2: optional Takeoff summary

Version `2` preserves all version `1` fields and adds `takeoff`. Units are mm/mm²; all pages and hidden measurements are included, regardless of display settings.

When selected, `projectTotals` contains `key`, `label`, `archived`, `measurementCount`, `excludedCount`, and `length`, `perimeter`, `area`, `count`. Each quantity is `{kind: "value", value: number}`, `{kind: "absent"}`, or `{kind: "unavailable"}`; aggregate overflow is unavailable.

`breakdowns` contains the selected page, type and classification views in that order, with dimensions in catalog order. Each entry has `type`, `dimension` (`null` or `{id, name, archived}`), and `groups` using the same structure as `projectTotals`. Views are independent; do not add them together. Archived classifications and unassigned measurements remain included.

## Schema version 3: native item counts

Version `3` preserves the preceding fields and permits `type: "count"` measurements. Each Count measurement contains one or more points, with one item per point, `calibrationId: null`, numeric `count` equal to `points.length`, and `lengthMm`, `perimeterMm`, and `areaMm2` all `null`. Names, notes, visibility and classification assignments follow the same rules as paths. Count markers require no calibration; path measurements still require their own valid calibration.

When a Takeoff summary is selected, its `count` quantity sums the items in Count measurements, independently of physical quantities and `measurementCount` (the number of measurement records of every type). Its status is `absent` when the group has no valid Count markers.

## Schema version 5: revision clouds as markup

Version `5` preserves the preceding fields and applies whenever the project has any revision cloud (version `4` exports of clouds always carried a calibration and numeric results).

A cloud is markup unless the project setting **Measure revision clouds** is on and the cloud has a scale. Because of that:

- `calibrationId` of a `"cloud"` measurement may be `null`: clouds can be drawn without a scale, as Count markers can. Every other path type still requires a valid calibration.
- `lengthMm`, `perimeterMm` and `areaMm2` of a cloud are all `null` unless the project measures clouds and the cloud has a `calibrationId`. A cloud with a `calibrationId` is still exported with `null` results while the setting is off. When they are present, `perimeterMm` and `areaMm2` follow the control polygon (straight sides between the vertices, ignoring the scallops), so they are approximate.
- With a Takeoff summary selected, unmeasured clouds count in `measurementCount` but add nothing to `length`, `perimeter` or `area`, and are not reported as excluded.

## Schema version 6: derived quantities and prices

Version `6` preserves the preceding fields and applies only when the project has classification rates (see [Classifications, lists and Takeoff](user-guide.md#classifications-lists-and-takeoff)); without them the output is identical to versions `1`–`5`. It adds two top-level fields:

- `currency`: the project's ISO 4217 code, or `null` when none is set. Prices are never converted.
- `classificationRates`: one entry per value with rates, in catalog order: `{valueId, derivation, price}`. `derivation` is `null` or `{source: "length" | "perimeter" | "area", factorMm}`, where `factorMm` is the height (length or perimeter source) or thickness (area source) in millimetres. `price` is `null` or `{amount, basis, unit}`, with `amount` of zero or more in `currency`, `basis` one of `"length"`, `"perimeter"`, `"area"`, `"count"` or `"derived"`, and `unit` the unit the amount is per (`mm`, `cm`, `m`, `in`, `ft`, their squares or cubes, `ac` or `each`).

With a Takeoff summary selected, `takeoff` also has `volumeUnit` (`"mm³"`) and `currency`, and `projectTotals` and every group gain `derivedArea` (mm²), `derivedVolume` (mm³) and `cost` (in `currency`), each with the same quantity structure as above. Each value's base quantity is summed once and then multiplied by its factor or price; results from several values and dimensions are added together. A quantity is `unavailable` when it cannot be calculated and `absent` when the group has no value with that kind of rate or none of its measurements has the base quantity. Without rates, these fields are omitted.

## Schema version 7: named Count items

Version `7` preserves the preceding fields and applies only when at least one Count measurement has a named item; without named items the output is identical to versions `1`–`6`. Each `"count"` measurement with one or more named items includes `itemNames`: an array of strings aligned 1:1 with `points` (`""` for unnamed items). Count measurements with no named items omit `itemNames`.

## Schema version 8: waste percentage and slope factor

Version `8` preserves the preceding fields and applies only when at least one `classificationRates` entry carries a `wastePercent` or `slopeFactor`; without them the output is identical to versions `1`–`7`. Entries with adjustments include optional `wastePercent` (greater than `0`, e.g. `10` for `+10%`) and/or `slopeFactor` (greater than `1`, e.g. `1.15`). In `takeoff`, raw measured quantities (`length`, `perimeter`, `area`, `count`) remain unchanged while `derivedArea`, `derivedVolume`, and `cost` reflect the combined multiplier `(1 + wastePercent / 100) × slopeFactor`.

## Schema version 9: polygon cutouts

Version `9` preserves the preceding fields and applies only when at least one `"polygon"` measurement has interior cutouts; without cutouts the output is identical to versions `1`–`8`. Each polygon with cutouts includes `cutouts`: an array of non-overlapping simple closed rings (`Point[][]`) strictly inside the outer `points` ring. `areaMm2` reports the net area (outer area minus cutout areas) and `perimeterMm` reports the total boundary perimeter (outer perimeter plus cutout perimeters); Takeoff totals use these same net area and total perimeter values.
