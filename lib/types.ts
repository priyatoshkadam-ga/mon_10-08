export type ConsentState = {
  ad_storage?: "granted" | "denied";
  analytics_storage?: "granted" | "denied";
  ad_user_data?: "granted" | "denied";
  ad_personalization?: "granted" | "denied";
  cmp_source?: string;
  cmp_analytics?: "granted" | "denied";
  cmp_marketing?: "granted" | "denied";
};

export type IncomingTagEvent = {
  vendor: string;
  event_name: string;
  status: "ok" | "fail" | "warn";
  http_status?: number;
  latency_ms?: number;
  revenue_value?: number;
  currency?: string;
  consent_state?: ConsentState;
  failure_reason?: string;
  page_path?: string;
  session_hash?: string;
  device_class?: string;
  lcp_ms?: number;
  cls?: number;
  inp_ms?: number;
  fcp_ms?: number;
  ttfb_ms?: number;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_term?: string;
  utm_content?: string;
  referrer_domain?: string;
  console_errors?: number;
  gtm_loaded?: boolean;
  scripts_seen?: string[];
  script_timings?: Record<string, number[]>;
};

export type IngestPayload = {
  api_key: string;
  events: IncomingTagEvent[];
};

export const REQUIRED_PARAMS: Record<string, string[]> = {
  purchase: ["revenue_value", "currency"],
  add_to_cart: ["revenue_value"]
};
