// Domain types for the campaign formulation feature. Hand-written mirrors of the pydantic
// JSON the Python engine emits (`engine/src/ads_pilot_engine/formulate/models.py`).
//
// Money is kept as a decimal STRING, never a number: pydantic serialises `Decimal` to a JSON
// string ("250.00"), and float math would drift the cents the engine computed exactly.
// Optional fields the engine omits or sets to null are typed `| null`.
//
// This module has no runtime imports, so it is safe to import from client components.

export type Money = string; // decimal string as pydantic emits it, e.g. "250.00"
export type DistanceUnit = "mile" | "kilometer";
export type ObjectiveValue = "OUTCOME_LEADS" | "OUTCOME_TRAFFIC" | "OUTCOME_AWARENESS" | "OUTCOME_ENGAGEMENT" | "OUTCOME_SALES" | "OUTCOME_APP_PROMOTION";
export type BiddingValue = "LOWEST_COST_WITHOUT_CAP" | "LOWEST_COST_WITH_BID_CAP" | "COST_CAP" | "LOWEST_COST_WITH_MIN_ROAS";
export interface GeoInput { center_label: string; lat: string | null; lon: string | null; radius: Money; distance_unit: DistanceUnit }
export interface CampaignBriefInput { product_offer: string; target_customer: string; weekly_budget: Money; goal: "minimize_cpa_leads"; min_weekly_leads: number | null; geo: GeoInput; platform: "meta" }
export interface Objective { value: ObjectiveValue; reasoning: string }
export interface AudienceTargeting { age_min: number; age_max: number; genders: string[]; interests: string[]; placements: string[]; geo: GeoInput; reasoning: string }
export interface AdSet { name: string; audience: AudienceTargeting; weekly_budget: Money; reasoning: string; daily_budget: Money }
export interface BudgetSplit { weekly_cap: Money; ad_sets: AdSet[]; reasoning: string; weekly_total: Money; daily_total: Money }
export interface BiddingStrategy { value: BiddingValue; bid_amount: Money | null; reasoning: string }
export interface CampaignBrief { input: CampaignBriefInput; objective: Objective; budget_split: BudgetSplit; bidding: BiddingStrategy; generated_by: "rules" | "llm"; warnings: string[] }
export type CopyField = "primary_text" | "headline" | "description";
export interface CopyVariant { field: CopyField; text: string; truncated: boolean; original_length: number }
export interface ConceptBrief { format: "image" | "video"; title: string; visual_direction: string; composition: string; on_screen_text: string | null; duration_seconds: number | null; rationale: string }
export interface AdSetCreative { ad_set_name: string; headlines: CopyVariant[]; primary_texts: CopyVariant[]; descriptions: CopyVariant[]; concepts: ConceptBrief[] }
export interface MetaCopyLimits { primary_text: number; headline: number; description: number; max_variants_per_field: number }
export interface CreativeSet { brief_objective: string; ad_sets: AdSetCreative[]; generated_by: "templates" | "llm"; limits: MetaCopyLimits; warnings: string[] }
export interface CampaignFormulation { brief: CampaignBrief; creative: CreativeSet; warnings: string[] }
export interface FormulationFormValues { productOffer: string; targetCustomer: string; weeklyBudget: string; goal: "minimize_cpa_leads"; minWeeklyLeads: string; geoCenterLabel: string; geoLat: string; geoLon: string; geoRadius: string; geoDistanceUnit: DistanceUnit; variants: string; useLlm: boolean }
export type FieldErrors = Partial<Record<keyof FormulationFormValues, string>>;
export type FormulateResult = { ok: true; formulation: CampaignFormulation } | { ok: false; error: string; fieldErrors?: FieldErrors };
export type ReviewIssue = { severity: "error" | "warning"; path: string; message: string };
