import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;

/** Collects the inspected files and the measures and cycles of the working tree. */
record Gatherer(OnecxGuardrail o, Git git, Config cfg) {
    /** Only measures relevant files: the others are the same as in the previous state. */
    Facts gather(Changes relevant) throws IOException {
        Set<String> tracked = git.nul("ls-files", "-z", "--cached", "--others", "--exclude-standard");
        Tree now = new Tree(git.root(), tracked);
        Set<String> candidates = o.staged ? git.nul("diff", "--cached", "--name-only", "--relative", "-z", "--diff-filter=ACMR") : tracked;
        List<String> files = new ArrayList<>(now.java(cfg));
        files.retainAll(candidates);
        Survey survey = new Survey(now, cfg);
        Facts measured = relevant.none() ? survey.metrics(List.of()) : survey.metricsAndCycles(relevant.among(files));
        return new Facts(files, measured.measures(), measured.cycles());
    }
}
