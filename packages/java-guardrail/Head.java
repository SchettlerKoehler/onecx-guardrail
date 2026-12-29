import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Set;

/** The state before the change: HEAD extracted into an isolated temp dir and analysed there. */
record Head(Git git, Config cfg) {
    /** Only has what can decide about the facts: metrics of files over a limit, and cycles if there are any now. */
    Baseline load(Facts facts) throws IOException {
        Set<String> files = facts.filesOverLimit();
        boolean needsCycles = !facts.cycles().isEmpty();
        if ((files.isEmpty() && !needsCycles) || !git.hasHead()) {
            return Baseline.NONE;
        }
        Path tmp = Files.createTempDirectory("onecx-guardrail-");
        try {
            Tree head = new HeadTree(git).extract(tmp, p -> cfg.accepts(p) && (needsCycles || files.contains(p)));
            Survey survey = new Survey(head, cfg);
            return Baseline.of(needsCycles ? survey.metricsAndCycles(files) : survey.metrics(files));
        } finally {
            TempDirs.delete(tmp);
        }
    }
}
