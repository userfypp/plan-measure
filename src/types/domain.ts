import type { DefaultMeasurementFilters } from "../features/measurements/measurementFilters";

export type MetricLinearUnit = "mm" | "cm" | "m";
export type LinearUnit = MetricLinearUnit | "in" | "ft";
export type MeasurementDisplayUnit = LinearUnit | "ft-in";
export type AreaDisplay = "auto" | "ac";
export type MeasurementDecimalPlaces = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export interface Point {
  x: number;
  y: number;
}

export interface Calibration {
  start: Point;
  end: Point;
  referenceDistanceMm: number;
}

export interface UniformPageCalibration extends Calibration {
  id: string;
  name: string;
  mode: "uniform";
}

export type XyCalibrationReference = Calibration;

export interface XyPageCalibration {
  id: string;
  name: string;
  mode: "xy";
  xReference: XyCalibrationReference;
  yReference: XyCalibrationReference;
}

export type PageCalibration = UniformPageCalibration | XyPageCalibration;

/** Identifies one editable two-point reference within a page calibration. */
export type CalibrationReferenceKey = "uniform" | "x" | "y";

interface MeasurementBase {
  id: string;
  name: string;
  calibrationId: string;
}

export interface LineMeasurement extends MeasurementBase {
  type: "line";
  points: [Point, Point];
}

export interface PolygonMeasurement extends MeasurementBase {
  type: "polygon";
  points: Point[];
}

export type MeasurementV3 = LineMeasurement | PolygonMeasurement;

export interface PageStateV3 {
  pageNumber: number;
  calibrations: PageCalibration[];
  activeCalibrationId: string | null;
  nextCalibrationNumber: number;
  measurements: MeasurementV3[];
  nextLineNumber: number;
  nextPolygonNumber: number;
}

export interface PdfMetadata {
  name: string;
  size: number;
  lastModified: number;
}

export interface CsvExportSettings {
  columnOverrides: Record<string, boolean>;
}

export interface LegacySessionSettings {
  displayUnit: MetricLinearUnit;
  showLabels: boolean;
  showMeasurements: boolean;
  showCalibration: boolean;
}

export interface SessionSettingsV8 extends LegacySessionSettings {
  csvExport: CsvExportSettings;
}

export interface SessionSettingsV9 extends SessionSettingsV8 {
  measurementDecimalPlaces: MeasurementDecimalPlaces;
}

export interface SessionSettingsV13 extends Omit<SessionSettingsV9, "displayUnit"> {
  displayUnit: MeasurementDisplayUnit;
  areaDisplay: AreaDisplay;
}

export interface SessionSettingsV14 extends SessionSettingsV13 {
  /** Classification dimension whose value is shown in on-screen labels; null shows none. */
  labelClassificationDimensionId: string | null;
}

export interface SessionSettingsV15 extends SessionSettingsV14 {
  /**
   * Show area and perimeter for revision clouds, measured with straight sides between their
   * vertices (approximate: the scallops are ignored). False by default: clouds are markup with
   * no measures.
   */
  measureClouds: boolean;
}

export interface SessionSettingsV16 extends SessionSettingsV15 {
  /** Filters the measurement list starts with when the project opens; null follows the app-wide default. */
  defaultMeasurementFilters: DefaultMeasurementFilters | null;
}

interface LegacyMeasurementBase {
  id: string;
  name: string;
}

export interface LegacyLineMeasurement extends LegacyMeasurementBase {
  type: "line";
  points: [Point, Point];
}

export interface LegacyPolygonMeasurement extends LegacyMeasurementBase {
  type: "polygon";
  points: Point[];
}

export type LegacyMeasurement = LegacyLineMeasurement | LegacyPolygonMeasurement;

export interface LegacyPageState {
  pageNumber: number;
  calibration: Calibration | null;
  measurements: LegacyMeasurement[];
  nextLineNumber: number;
  nextPolygonNumber: number;
}

export interface SessionV1 {
  schemaVersion: 1;
  pdf: PdfMetadata;
  pageCount: number;
  currentPage: number;
  pages: Record<number, LegacyPageState>;
  settings: LegacySessionSettings;
}

export interface SessionV2 {
  schemaVersion: 2;
  pdf: PdfMetadata;
  pageCount: number;
  currentPage: number;
  pages: Record<number, PageStateV2>;
  settings: LegacySessionSettings;
}

export interface PageCalibrationV2 extends Calibration {
  id: string;
  name: string;
}

export interface PageStateV2 {
  pageNumber: number;
  calibrations: PageCalibrationV2[];
  activeCalibrationId: string | null;
  nextCalibrationNumber: number;
  measurements: MeasurementV3[];
  nextLineNumber: number;
  nextPolygonNumber: number;
}

export interface SessionV3 {
  schemaVersion: 3;
  pdf: PdfMetadata;
  pageCount: number;
  currentPage: number;
  pages: Record<number, PageStateV3>;
  settings: LegacySessionSettings;
}

export type LegacyPathMeasurementType = "line" | "polyline" | "polygon";
export type AreaMeasurementType = "polygon" | "rectangle" | "ellipse";
export type PathMeasurementType = LegacyPathMeasurementType | "rectangle" | "ellipse" | "cloud";
export type MeasurementType = PathMeasurementType | "count";

export interface AreaCutout {
  type: AreaMeasurementType;
  points: Point[];
}

export interface PathMeasurementV4 extends MeasurementBase {
  type: LegacyPathMeasurementType;
  points: Point[];
}

export type MeasurementV4 = PathMeasurementV4;

export type PathMeasurementCounters = Record<LegacyPathMeasurementType, number>;
export type MeasurementCounters = Record<MeasurementType, number>;

export interface PageStateV4 {
  pageNumber: number;
  calibrations: PageCalibration[];
  activeCalibrationId: string | null;
  nextCalibrationNumber: number;
  measurements: MeasurementV4[];
  nextMeasurementNumber: PathMeasurementCounters;
}

export interface SessionV4 {
  schemaVersion: 4;
  pdf: PdfMetadata;
  pageCount: number;
  currentPage: number;
  pages: Record<number, PageStateV4>;
  settings: LegacySessionSettings;
}

export interface ClassificationValue {
  id: string;
  name: string;
  archived: boolean;
}

export interface ClassificationDimensionV6 {
  id: string;
  name: string;
  values: ClassificationValue[];
}

export interface ClassificationCatalogV6 {
  dimensions: ClassificationDimensionV6[];
}

export interface ClassificationDimension {
  id: string;
  name: string;
  archived: boolean;
  values: ClassificationValue[];
}

export interface ClassificationCatalog {
  dimensions: ClassificationDimension[];
}

/** Measurement shape persisted by schema V5, before per-measurement visibility. */
export interface PathMeasurementV5 extends MeasurementBase {
  type: LegacyPathMeasurementType;
  points: Point[];
  classificationValueIds: string[];
}

export type MeasurementV5 = PathMeasurementV5;

export interface PageStateV5 {
  pageNumber: number;
  calibrations: PageCalibration[];
  activeCalibrationId: string | null;
  nextCalibrationNumber: number;
  measurements: MeasurementV5[];
  nextMeasurementNumber: PathMeasurementCounters;
}

export interface SessionV5 {
  schemaVersion: 5;
  pdf: PdfMetadata;
  pageCount: number;
  currentPage: number;
  pages: Record<number, PageStateV5>;
  settings: LegacySessionSettings;
  classificationCatalog: ClassificationCatalogV6;
}

interface PathMeasurementBase extends Omit<MeasurementBase, "calibrationId"> {
  points: Point[];
  classificationValueIds: string[];
  visible: boolean;
  note?: string;
  /** Where the user dragged the label, relative to its default position (page units); absent = default. */
  labelOffset?: Point;
}

export interface LinearPathMeasurement extends PathMeasurementBase {
  type: "line" | "polyline";
  calibrationId: string;
}

export interface AreaPathMeasurement extends PathMeasurementBase {
  type: AreaMeasurementType;
  calibrationId: string;
  /** Optional interior cutouts. */
  cutouts?: AreaCutout[];
}

export interface CloudMeasurement extends PathMeasurementBase {
  type: "cloud";
  /** Null only on a revision cloud drawn without a scale. */
  calibrationId: string | null;
  /** Palette color (`#rrggbb`). */
  color?: string;
}

/** Path shape used by historical sessions and current measurements. */
export type PathMeasurement = LinearPathMeasurement | AreaPathMeasurement | CloudMeasurement;

export interface CountMeasurement extends PathMeasurementBase {
  type: "count";
  calibrationId: null;
  /** Optional names of the items, by position in `points`; shorter than `points` when the last items are unnamed. */
  itemNames?: string[];
}

export type Measurement = PathMeasurement | CountMeasurement;

export interface PageState {
  pageNumber: number;
  calibrations: PageCalibration[];
  activeCalibrationId: string | null;
  nextCalibrationNumber: number;
  measurements: Measurement[];
  nextMeasurementNumber: MeasurementCounters;
}

export interface SessionV6 {
  schemaVersion: 6;
  pdf: PdfMetadata;
  pageCount: number;
  currentPage: number;
  pages: Record<number, PageState>;
  settings: LegacySessionSettings;
  classificationCatalog: ClassificationCatalogV6;
}

export interface SessionV7 {
  schemaVersion: 7;
  pdf: PdfMetadata;
  pageCount: number;
  currentPage: number;
  pages: Record<number, PageState>;
  settings: LegacySessionSettings;
  classificationCatalog: ClassificationCatalog;
}

export interface SessionV8 {
  schemaVersion: 8;
  pdf: PdfMetadata;
  pageCount: number;
  currentPage: number;
  pages: Record<number, PageState>;
  settings: SessionSettingsV8;
  classificationCatalog: ClassificationCatalog;
}

export interface SessionV9 {
  schemaVersion: 9;
  pdf: PdfMetadata;
  pageCount: number;
  currentPage: number;
  pages: Record<number, PageState>;
  settings: SessionSettingsV9;
  classificationCatalog: ClassificationCatalog;
}

export interface SessionV10 {
  schemaVersion: 10;
  pdf: PdfMetadata;
  pageCount: number;
  currentPage: number;
  pages: Record<number, PageState>;
  settings: SessionSettingsV13;
  classificationCatalog: ClassificationCatalog;
}

export interface SessionV11 {
  schemaVersion: 11;
  pdf: PdfMetadata;
  pageCount: number;
  currentPage: number;
  pages: Record<number, PageState>;
  pageLabelOverrides: Record<number, string>;
  settings: SessionSettingsV13;
  classificationCatalog: ClassificationCatalog;
}

export interface SessionV12 extends Omit<SessionV11, "schemaVersion" | "pages"> {
  schemaVersion: 12;
  pages: Record<number, PageState>;
}

export interface SessionV13 extends Omit<SessionV12, "schemaVersion"> {
  schemaVersion: 13;
}

export interface SessionV14 extends Omit<SessionV13, "schemaVersion" | "settings"> {
  schemaVersion: 14;
  settings: SessionSettingsV14;
}

export interface SessionV15 extends Omit<SessionV14, "schemaVersion" | "settings"> {
  schemaVersion: 15;
  settings: SessionSettingsV15;
}

export interface SessionV16 extends Omit<SessionV15, "schemaVersion" | "settings"> {
  schemaVersion: 16;
  settings: SessionSettingsV16;
}

export interface SessionSettings extends SessionSettingsV16 {
  /** ISO 4217 code of the single currency of the project's prices; null when none is set. */
  currency: string | null;
}

/** Measure a derived quantity comes from: length and perimeter give area, area gives volume. */
export type DerivedQuantitySource = "length" | "perimeter" | "area";

export interface ClassificationValueDerivation {
  source: DerivedQuantitySource;
  /** Height or thickness in millimetres; finite and greater than zero. */
  factorMm: number;
}

export type PriceBasis = "length" | "perimeter" | "area" | "count" | "derived";
export type PriceUnit = LinearUnit | `${LinearUnit}²` | "ac" | `${LinearUnit}³` | "each";

export interface ClassificationValuePrice {
  /** Price per `unit`; finite and not negative. */
  amount: number;
  basis: PriceBasis;
  unit: PriceUnit;
}

export interface ClassificationValueRatesV17 {
  valueId: string;
  derivation: ClassificationValueDerivation | null;
  /** Never null together with `derivation`. */
  price: ClassificationValuePrice | null;
}

export interface ClassificationValueRates extends ClassificationValueRatesV17 {
  /** Optional material overage percentage (finite and greater than zero, e.g. 10 for +10%). */
  wastePercent?: number;
  /** Optional slope multiplier for pitched surfaces/ramps (finite and greater than 1, e.g. 1.15). */
  slopeFactor?: number;
}

export interface SessionV17 extends Omit<SessionV16, "schemaVersion" | "settings"> {
  schemaVersion: 17;
  settings: SessionSettings;
  /** In catalogue order (dimension, then value). */
  classificationRates: ClassificationValueRatesV17[];
}

export interface SessionV18 extends Omit<SessionV17, "schemaVersion" | "classificationRates"> {
  schemaVersion: 18;
  /** In catalogue order (dimension, then value). */
  classificationRates: ClassificationValueRates[];
}

export interface SessionV19 extends Omit<SessionV18, "schemaVersion"> {
  schemaVersion: 19;
}

export interface SessionV20 extends Omit<SessionV19, "schemaVersion"> {
  schemaVersion: 20;
}

export type CurrentSession = SessionV20;

export type Tool = "select" | "hand" | "calibrate" | MeasurementType;

export interface ViewTransform {
  zoom: number;
  panX: number;
  panY: number;
}

export interface LogicalPageBounds {
  width: number;
  height: number;
  rotation: 0 | 90 | 180 | 270;
}

export type DrawingDraft =
  | { type: "calibrate"; points: Point[] }
  | {
      type: "path";
      measurementType: MeasurementType;
      points: Point[];
      /** When set, finishing this draft subtracts it as a cutout from that area measurement. */
      cutoutTargetId?: string;
    };
