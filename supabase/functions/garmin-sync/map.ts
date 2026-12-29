// Garmin's activity list → what cardio_details and gym_details store. No imports, so it can
// be tested on its own.

// Garmin's type → [sport, type]. Anything not here (walks, golf, football) is
// left out, so nothing already in the app shows up twice.
const TYPES: Record<string, [string, string | null]> = {
  running: ["run", null],
  street_running: ["run", "road"],
  trail_running: ["run", "trail"],
  ultra_run: ["run", "trail"],
  track_running: ["run", "track"],
  treadmill_running: ["run", "treadmill"],
  indoor_running: ["run", "treadmill"],
  virtual_run: ["run", "treadmill"],
  cycling: ["ride", null],
  road_biking: ["ride", "road"],
  track_cycling: ["ride", "road"],
  gravel_cycling: ["ride", "gravel"],
  cyclocross: ["ride", "gravel"],
  mountain_biking: ["ride", "mountain"],
  downhill_biking: ["ride", "mountain"],
  indoor_cycling: ["ride", "indoor"],
  virtual_ride: ["ride", "indoor"],
  e_bike_fitness: ["ride", null],
  e_bike_mountain: ["ride", "mountain"],
  swimming: ["swim", null],
  lap_swimming: ["swim", "pool"],
  open_water_swimming: ["swim", "open_water"],
};

// Gym sessions, only for people with garmin_links.include_gym: Garmin's type →
// [session type, name if it hasn't got one].
const GYM: Record<string, [string, string]> = {
  strength_training: ["strength", "Strength"],
  hiit: ["hiit", "HIIT"],
  pilates: ["class", "Pilates"],
  indoor_cardio: ["cardio", "Cardio"],
};

// Whole numbers inside the database's limits, or null.
const whole = (v: unknown, min: number, max: number) => {
  const n = Math.round(Number(v));
  return v !== null && v !== undefined && Number.isFinite(n) && n >= min && n <= max ? n : null;
};

export const typeKey = (a: any): string =>
  String(typeof a?.activityType === "string" ? a.activityType : a?.activityType?.typeKey ?? "").toLowerCase();

export function mapActivity(a: any, gym = false) {
  const gymType = gym ? GYM[typeKey(a)] : undefined;
  const type = gymType ? ["gym", gymType[0]] : TYPES[typeKey(a)];
  const id = String(a?.activityId ?? "");
  // The start in the place it happened, so a late run is on the right day.
  const date = String(a?.startTimeLocal ?? "").slice(0, 10);
  if (!type || !/^\d+$/.test(id) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;

  // Garmin documents seconds for some lists and milliseconds for others.
  // Distance ÷ speed says which this is.
  let seconds = Number(a.duration);
  const speed = Number(a.averageSpeed), metres = Number(a.distance);
  if (speed > 0 && metres > 0 && (seconds * speed) / metres > 100) seconds /= 1000;
  // Gym has no distance. More than 12 hours can only be milliseconds.
  else if (gymType && seconds > 43200) seconds /= 1000;

  const item = {
    id,
    sport: type[0],
    kind: type[1],
    name: String(a.activityName ?? "").trim().slice(0, 60) || gymType?.[1] || null,
    date,
    distance_m: gymType ? null : whole(a.distance, 1, 1000000),
    duration_seconds: whole(seconds, 1, 360000),
    elevation_m: type[0] === "swim" || gymType ? null : whole(a.elevationGain, 0, 20000),
    avg_heart_rate: whole(a.averageHR ?? a.averageHeartRate, 30, 250),
  };
  return item.distance_m || item.duration_seconds ? item : null;
}
