import java.io.IOException;
import java.util.ArrayList;
import java.util.List;

/** Compares the facts with the previous state and returns the sorted violations. */
record Checks(OnecxGuardrail o, Git git, Config cfg, Changes changes) {
    List<Violation> run(Facts facts, Baseline prev) throws IOException {
        List<Violation> vs = new ArrayList<>();
        vs.addAll(MetricChecks.violations(facts, prev));
        vs.addAll(CycleChecks.newCycles(facts, prev));
        Suppressions suppressions = new Suppressions(AddedLines.in(o, git, changes), cfg);
        for (String f : facts.files()) {
            vs.addAll(suppressions.scan(f));
        }
        vs.sort(Violation.ORDER);
        return vs;
    }
}
