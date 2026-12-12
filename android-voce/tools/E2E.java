import it.roomandrelax.voce.core.*;
import java.time.LocalDate;

/** Prova con un planner vero: java E2E <url> <token agente> */
public class E2E {
    public static void main(String[] a) throws Exception {
        Planner p = new HttpPlanner(a[0], a[1]);
        System.out.println("camere: " + p.rooms().size());
        Assistant s = new Assistant(p, LocalDate.of(2026, 12, 12), "+393331234567", "riserva", "prova");
        String[] in = {"sì", "Mario Rossi", "dal 5 all'8 agosto", "due", "la prima", "ok", "sì"};
        System.out.println("A: " + s.start(false).say);
        Assistant.Reply r = null;
        for (String x : in) { System.out.println("TU: " + x); r = s.answer(x); System.out.println("A: " + r.say); }
        System.out.println(r.saved ? "SALVATA" : "NON SALVATA");
        // seconda prenotazione sulle stesse date e stessa camera: deve proporre solo quelle libere
        Assistant s2 = new Assistant(p, LocalDate.of(2026, 12, 12), "", "riserva", "");
        s2.start(true); s2.answer("Anna Verdi"); s2.answer("dal 6 al 7 agosto"); System.out.println("A2: " + s2.answer("2").say);
        try { new HttpPlanner(a[0], "sbagliato").rooms(); System.out.println("ERRORE: token sbagliato accettato"); } catch (Planner.PlannerException e) { System.out.println("token sbagliato → " + e.getMessage()); }
    }
}
