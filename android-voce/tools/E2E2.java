import it.roomandrelax.voce.core.*;
import java.time.LocalDate;
public class E2E2 { public static void main(String[] a) throws Exception {
  Planner p = new HttpPlanner(a[0], a[1]); LocalDate t = LocalDate.of(2026, 12, 12);
  for (String[] g : new String[][]{{"Mario Rossi","2027-08-05","2027-08-08"},{"Luigi Rossi","2027-09-05","2027-09-08"}}) {
    Planner.Request q = new Planner.Request(); q.roomId = p.rooms().get(0).id; q.from = g[1]; q.to = g[2]; q.nome = g[0].split(" ")[0]; q.cognome = g[0].split(" ")[1]; q.total = 100; p.create(q); }
  Assistant s = new Assistant(p, t, "", "riserva", ""); s.start();
  String[] in = {"cancella la prenotazione di Rossi", "quella di settembre", "sì"};
  System.out.println("A: " + s.start().say);
  Assistant.Reply r = null; for (String x : in) { System.out.println("TU: " + x); r = s.answer(x); System.out.println("A: " + r.say); }
  System.out.println(r.saved ? "CANCELLATA" : "NO");
  System.out.println("ancora attive a nome Rossi: " + p.find("Rossi", "2026-12-12").stream().filter(b -> !"annullata".equals(b.status)).count());
}}
