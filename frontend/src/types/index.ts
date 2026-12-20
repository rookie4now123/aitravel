export type IntercityTransportMode =
  | 'auto'
  | 'flight'
  | 'train'
  | 'car'
  | 'vessel'

export type MemoryCategory =
  | 'dietary'
  | 'style'
  | 'preference'
  | 'budget'
  | 'episodic'

export interface DestinationStop {
  city: string
  days?: number | null
}

export interface TripRequestPayload {
  origin?: string | null
  destination: string
  destinations: DestinationStop[]
  return_to_origin: boolean
  intercity_transport: IntercityTransportMode
  start_date: string
  end_date: string
  travelers: number
  budget: number
  preferences: string[]
  pace?: string | null
  dietary_preferences: string[]
  hotel_level?: string | null
  special_notes?: string | null
  user_id?: string | null
  guest_memories?: string[]
  outbound_transit_hint?: string | null
  return_transit_hint?: string | null
  language?: string | null
}

export interface TripEditPayload {
  trip_id: string
  current_itinerary: Itinerary
  user_instruction: string
  edit_scope?: string | null
  preserve_constraints: string[]
  language?: string | null
}

export type SpotBlockKind = 'sightseeing' | 'transit' | 'checkin' | 'rest'

export interface SpotItem {
  name: string
  start_time?: string | null
  end_time?: string | null
  description?: string | null
  estimated_cost?: number
  location?: string | null
  image_url?: string | null
  address?: string | null
  latitude?: number | null
  longitude?: number | null
  poi_id?: string | null
  kind?: SpotBlockKind
  is_estimated?: boolean | null
}

export interface MealItem {
  name: string
  meal_type: string
  estimated_cost?: number
  notes?: string | null
  address?: string | null
  latitude?: number | null
  longitude?: number | null
}

export interface HotelItem {
  name: string
  level?: string | null
  estimated_cost?: number
  location?: string | null
  address?: string | null
  latitude?: number | null
  longitude?: number | null
}

export interface TransportItem {
  mode: string
  from_place?: string | null
  to_place?: string | null
  estimated_cost?: number
  duration?: string | null
  distance_km?: number | null
  estimated_minutes?: number | null
}

export interface TravelLeg {
  from_city: string
  to_city: string
  mode: string
  departure_day?: number | null
  departure_date?: string | null
  carrier?: string | null
  service_number?: string | null
  flight_numbers?: string[]
  departure_hub?: string | null
  arrival_hub?: string | null
  departure_time?: string | null
  arrival_time?: string | null
  arrival_day_offset?: number
  stops?: number | null
  is_estimated?: boolean
  estimated_distance_km?: number | null
  estimated_duration_hours?: number | null
  estimated_cost: number
  from_latitude?: number | null
  from_longitude?: number | null
  to_latitude?: number | null
  to_longitude?: number | null
  booking_url?: string | null
  booking_token?: string | null
  notes?: string | null
}

export interface DayPlan {
  day_index: number
  date?: string | null
  city?: string | null
  theme?: string | null
  spots: SpotItem[]
  meals: MealItem[]
  hotel?: HotelItem | null
  transport: TransportItem[]
  notes: string[]
}

export interface BudgetBreakdown {
  transport: number
  hotel: number
  meals: number
  tickets: number
  other: number
  total: number
}

export interface Itinerary {
  trip_id: string
  destination: string
  origin?: string | null
  destinations: string[]
  summary: string
  intercity_legs: TravelLeg[]
  hero_image_url?: string | null
  language?: string
  days: DayPlan[]
  estimated_budget: number
  budget_breakdown: BudgetBreakdown
  tips: string[]
  packing_tips: string[]
  source_notes: string[]
}

export interface TripSaveResponse {
  message: string
  trip_id: string
}

export interface TripSummaryItem {
  trip_id: string
  user_id?: string | null
  destination: string
  summary: string
  created_at?: string | null
  updated_at?: string | null
}

export interface TripListResponse {
  total: number
  items: TripSummaryItem[]
}

export interface TripDetailResponse {
  trip_id: string
  user_id?: string | null
  itinerary: Itinerary
  created_at?: string | null
  updated_at?: string | null
}

export type WeatherAlertType =
  | 'rain'
  | 'extreme_heat'
  | 'extreme_cold'
  | 'storm'

export interface WeatherForecastDay {
  date?: string | null
  week?: string | null
  weather_code?: number | null
  day_weather?: string | null
  night_weather?: string | null
  day_temp?: string | null
  night_temp?: string | null
  day_wind?: string | null
  night_wind?: string | null
  precip_prob?: number | null
  temp_max?: number | null
  temp_min?: number | null
}

export interface WeatherForecastResponse {
  city: string
  province?: string | null
  adcode?: string | null
  report_time?: string | null
  days: WeatherForecastDay[]
}

export interface WeatherConflictStop {
  stop_index: number
  name: string
  reason: string
}

export interface WeatherConflictDay {
  day_index: number
  date: string
  city?: string | null
  alert_type: WeatherAlertType
  precip_prob?: number | null
  temp_max?: number | null
  temp_min?: number | null
  summary: string
  affected_stops: WeatherConflictStop[]
}

export interface WeatherConflictResponse {
  conflicts: WeatherConflictDay[]
}

export interface IndoorStopCandidate {
  name: string
  category: string
  address?: string | null
  latitude?: number | null
  longitude?: number | null
  poi_id?: string | null
  estimated_duration_minutes: number
  estimated_cost?: number | null
  description: string
}

export interface WeatherSwapSuggestion {
  swap_id: string
  day_index: number
  stop_index: number
  original_stop_name: string
  suggested_stop: IndoorStopCandidate
  reason: string
  updated_transit_minutes?: number | null
}

export interface WeatherReplanRequest {
  day_index: number
  current_itinerary?: Itinerary | null
  weather_summary?: string | null
  alert_type?: WeatherAlertType | null
  precip_prob?: number | null
  language?: string | null
}

export interface WeatherReplanResponse {
  trip_id: string
  day_index: number
  weather_summary: string
  alert_type?: WeatherAlertType | null
  swaps: WeatherSwapSuggestion[]
}

export interface ApplyWeatherSwapsRequest {
  day_index: number
  swaps: WeatherSwapSuggestion[]
  current_itinerary?: Itinerary | null
  persist?: boolean
}

export interface ChatMessageItem {
  role: 'user' | 'assistant'
  content: string
  created_at: string
}

export interface TripSlots {
  origin?: string | null
  destination?: string | null
  destinations: DestinationStop[]
  return_to_origin: boolean
  intercity_transport: IntercityTransportMode
  start_date?: string | null
  end_date?: string | null
  duration_days?: number | null
  travelers?: number | null
  budget?: number | null
  preferences: string[]
  pace?: string | null
  dietary_preferences: string[]
  hotel_level?: string | null
  special_notes?: string | null
  outbound_transit_hint?: string | null
  return_transit_hint?: string | null
}

export interface AgentChatRequestPayload {
  message: string
  session_id?: string | null
  user_id?: string | null
  guest_memories?: string[]
  current_itinerary?: Itinerary | null
  language?: string | null
}

export type AgentChatStatus =
  | 'needs_clarification'
  | 'itinerary_ready'
  | 'itinerary_updated'
  | 'answered'

export interface AgentChatResponse {
  session_id: string
  status: AgentChatStatus
  assistant_message: string
  missing_mandatory: string[]
  awaiting_optional_preferences: boolean
  extracted_slots: TripSlots
  itinerary?: Itinerary | null
  history: ChatMessageItem[]
  language?: string
}

export interface GuestMemoryItem {
  id: string
  category: MemoryCategory
  content: string
}

export interface UserMemoryCreatePayload {
  category: MemoryCategory
  content: string
}

export interface UserMemoryItem {
  memory_id: string
  user_id: string
  category: MemoryCategory
  content: string
  created_at?: string | null
  updated_at?: string | null
}

export interface UserMemoryListResponse {
  user_id: string
  total: number
  items: UserMemoryItem[]
}

export interface ToolCallMetric {
  tool: string
  args: Record<string, unknown>
  duration_ms: number
  ok: boolean
}

export interface AgentRunMetrics {
  run_id: string
  endpoint: string
  destination?: string | null
  model: string
  started_at: string
  total_duration_ms: number
  llm_call_count: number
  tool_call_count: number
  prompt_tokens: number
  completion_tokens: number
  total_tokens: number
  estimated_cost_usd: number
  critic_passed?: boolean | null
  revision_triggered: boolean
  tool_calls: ToolCallMetric[]
}

export interface AgentObservabilitySummary {
  total_runs_recorded: number
  avg_latency_ms: number
  total_tokens: number
  total_estimated_cost_usd: number
  tool_usage_counts: Record<string, number>
  recent_runs: AgentRunMetrics[]
}

export interface SseProgressEvent {
  stage: string
  message: string
  tool?: string
  args?: Record<string, unknown>
  duration_ms?: number
  ok?: boolean
  passed?: boolean
  scores?: Record<string, number>
  issues?: string[]
}

export interface DemoTripSummary {
  demo_id: string
  title: string
  subtitle: string
  route: string
  mode: string
  days: number
  travelers: number
  estimated_budget: number
  tags: string[]
}

export interface DemoTripListResponse {
  total: number
  items: DemoTripSummary[]
}

export interface QuotaStatus {
  quota_enabled: boolean
  daily_free_plans_limit: number
  plans_used_today: number
  plans_remaining_today: number
  hourly_chat_limit: number
  chat_used_this_hour: number
  chat_remaining_this_hour: number
  global_kill_switch_active: boolean
  global_daily_limit_reason?: 'daily_usage_limit' | 'token_budget' | null
  global_daily_requests_used?: number
  global_daily_requests_limit?: number
  global_daily_requests_remaining?: number
  global_daily_tokens_used: number
  global_daily_tokens_limit: number
  global_daily_cost_usd: number
  global_daily_cost_limit_usd: number
  reset_at_utc: string
}
