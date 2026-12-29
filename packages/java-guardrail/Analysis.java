import java.util.Collection;
import java.util.List;
import java.util.Optional;

/** The measures of one file, or why it has none: a file that cannot be parsed does not fail the run. */
record Analysis(Collection<Measure> measures, Optional<String> skipped) {
    static Analysis of(Collection<Measure> measures) {
        return new Analysis(measures, Optional.empty());
    }

    static Analysis skip(String rel, RuntimeException e) {
        String reason = String.valueOf(e.getMessage()).lines().findFirst().orElse("");
        return new Analysis(List.of(), Optional.of("onecx-guardrail: skipped " + rel + " (" + reason + ")"));
    }
}
