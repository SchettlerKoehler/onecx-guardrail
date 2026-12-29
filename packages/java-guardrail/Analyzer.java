import java.io.UncheckedIOException;
import java.nio.file.Path;
import java.util.Collection;
import java.util.List;

/** Computes all measures of Java files. */
final class Analyzer {
    private final Config cfg;
    private final PmdLanguage language = new PmdLanguage();

    Analyzer(Config cfg) {
        this.cfg = cfg;
    }

    private Collection<Measure> analyze(Path dir, String rel) {
        try {
            return language.read(dir.resolve(rel), new Collector(cfg, rel)::collect);
        } catch (UncheckedIOException e) {
            throw e;
        } catch (RuntimeException e) {
            return Skipped.warn(rel, e);
        }
    }

    /** Measures of files below dir, in the order of the files. */
    List<Measure> measures(Path dir, List<String> files) {
        return files.parallelStream().flatMap(f -> analyze(dir, f).stream()).toList();
    }
}
