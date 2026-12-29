import java.io.IOException;
import java.nio.file.Files;

/** Chooses the "before" state: nothing (--strict), a baseline file, or HEAD. */
record Previous(OnecxGuardrail o, Git git, Config cfg) {
    /** Whether the previous state is HEAD, so that files without changes cannot be worse. */
    boolean isHead() {
        return !o.strict && !o.initBaseline && o.baseline == null && !Files.exists(git.defaultBaseline());
    }

    Baseline load(Facts facts) throws IOException {
        if (o.strict) {
            return Baseline.NONE;
        }
        if (isHead()) {
            return new Head(git, cfg).load(facts);
        }
        return Baseline.read(o.baseline != null ? o.baseline : git.defaultBaseline());
    }
}
