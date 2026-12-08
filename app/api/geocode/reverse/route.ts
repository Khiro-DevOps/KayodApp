import { createClient } from "@/lib/supabase/server";
import { reverseNominatim } from "@/lib/nominatim";

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (!["employee", "hr", "hr_manager", "admin"].includes(String(profile?.role))) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }
  const params = new URL(request.url).searchParams;
  const lat = Number(params.get("lat"));
  const lon = Number(params.get("lon"));
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    return Response.json({ error: "Invalid coordinates" }, { status: 400 });
  }
  try { return Response.json(await reverseNominatim(lat, lon)); } catch { return Response.json({ error: "Geocoding failed" }, { status: 502 }); }
}
