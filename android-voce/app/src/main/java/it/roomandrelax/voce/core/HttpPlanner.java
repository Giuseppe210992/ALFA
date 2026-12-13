package it.roomandrelax.voce.core;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Parla con il server MCP del planner (JSON-RPC su HTTPS, token "Agente AI"). */
public final class HttpPlanner implements Planner {
    private final String base, token;

    public HttpPlanner(String baseUrl, String token) {
        String b = baseUrl == null ? "" : baseUrl.trim();
        while (b.endsWith("/")) b = b.substring(0, b.length() - 1);
        if (b.endsWith("/mcp")) b = b.substring(0, b.length() - 4);
        this.base = b; this.token = token == null ? "" : token.trim();
    }

    private JSONObject call(String tool, JSONObject args) throws PlannerException {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(base + "/mcp").openConnection();
            c.setConnectTimeout(10000); c.setReadTimeout(20000); c.setRequestMethod("POST"); c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json"); c.setRequestProperty("Accept", "application/json");
            c.setRequestProperty("Authorization", "Bearer " + token);
            JSONObject body = new JSONObject().put("jsonrpc", "2.0").put("id", 1).put("method", "tools/call")
                .put("params", new JSONObject().put("name", tool).put("arguments", args));
            try (OutputStream o = c.getOutputStream()) { o.write(body.toString().getBytes(StandardCharsets.UTF_8)); }
            int code = c.getResponseCode();
            if (code == 401) throw new PlannerException("Token non valido o revocato.");
            if (code == 429) throw new PlannerException("Troppi tentativi, riprova tra poco.");
            if (code != 200) throw new PlannerException("Il planner ha risposto " + code + ".");
            String text = read(c.getInputStream());
            JSONObject resp = new JSONObject(text);
            if (resp.has("error")) throw new PlannerException(resp.getJSONObject("error").optString("message", "Errore del planner."));
            JSONObject res = resp.getJSONObject("result");
            String out = res.getJSONArray("content").getJSONObject(0).getString("text");
            if (res.optBoolean("isError", false)) throw new PlannerException(out);
            return out.trim().startsWith("[") ? new JSONObject().put("list", new JSONArray(out)) : new JSONObject(out);
        } catch (PlannerException e) { throw e;
        } catch (JSONException e) { throw new PlannerException("Risposta del planner non valida.");
        } catch (java.io.IOException e) { throw new PlannerException("Planner non raggiungibile: " + e.getMessage()); }
        finally { if (c != null) c.disconnect(); }
    }

    private static String read(InputStream in) throws java.io.IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream(); byte[] buf = new byte[4096]; int n;
        while ((n = in.read(buf)) > 0) b.write(buf, 0, n);
        return b.toString("UTF-8");
    }

    @Override public List<Room> availability(String from, String to, int guests) throws PlannerException {
        try {
            JSONObject r = call("check_availability", new JSONObject().put("from", from).put("to", to).put("guests", guests));
            List<Room> out = new ArrayList<>(); JSONArray a = r.getJSONArray("rooms");
            for (int i = 0; i < a.length(); i++) { JSONObject o = a.getJSONObject(i); out.add(new Room(o.getString("id"), o.getString("name"), o.getBoolean("free"), o.optDouble("price", 0))); }
            return out;
        } catch (JSONException e) { throw new PlannerException("Risposta del planner non valida."); }
    }

    @Override public List<Room> rooms() throws PlannerException {
        try {
            JSONObject r = call("list_rooms", new JSONObject()); JSONArray a = r.getJSONArray("list"); List<Room> out = new ArrayList<>();
            for (int i = 0; i < a.length(); i++) { JSONObject o = a.getJSONObject(i); out.add(new Room(o.getString("id"), o.getString("name"), true, 0)); }
            return out;
        } catch (JSONException e) { throw new PlannerException("Risposta del planner non valida."); }
    }

    @Override public String create(Request q) throws PlannerException {
        try {
            JSONObject a = new JSONObject().put("roomId", q.roomId).put("from", q.from).put("to", q.to).put("nome", q.nome).put("pax", q.pax).put("total", q.total)
                .put("status", q.status).put("source", "Diretto").put("notes", q.notes);
            if (!q.cognome.isEmpty()) a.put("cognome", q.cognome);
            if (!q.phone.isEmpty()) a.put("phone", q.phone);
            JSONObject r = call("create_booking", a);
            return r.optString("guest", q.nome) + " " + r.optString("from", q.from) + " → " + r.optString("to", q.to);
        } catch (JSONException e) { throw new PlannerException("Risposta del planner non valida."); }
    }

    @Override public List<Booking> find(String word, String notBefore) throws PlannerException {
        try {
            JSONObject r = call("list_bookings", new JSONObject().put("query", word).put("from", notBefore).put("to", "2100-01-01").put("limit", 200));
            List<Booking> out = new ArrayList<>(); JSONArray a = r.getJSONArray("bookings");
            for (int i = 0; i < a.length(); i++) { JSONObject o = a.getJSONObject(i);
                out.add(new Booking(o.getString("id"), o.optString("guest", ""), o.optString("room", ""), o.getString("from"), o.getString("to"), o.optString("status", "prenotata"))); }
            return out;
        } catch (JSONException e) { throw new PlannerException("Risposta del planner non valida."); }
    }

    @Override public void cancel(String id) throws PlannerException {
        try { call("cancel_booking", new JSONObject().put("id", id)); }
        catch (JSONException e) { throw new PlannerException("Risposta del planner non valida."); }
    }
}
