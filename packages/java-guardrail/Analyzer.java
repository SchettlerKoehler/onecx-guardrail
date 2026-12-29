import java.io.UncheckedIOException;
import java.nio.file.Path;
import java.util.List;
import java.util.Optional;

/** Computes all measures of Java files. */
final class Analyzer {
    private final Config cfg;
    private final PmdLanguage language = new PmdLanguage();

    Analyzer(Config cfg) {
        this.cfg = cfg;
    }

    private Analysis analyze(Path dir, String rel) {
        try {
            return Analysis.of(language.read(dir.resolve(rel), new Collector(cfg, rel)::collect));
        } catch (UncheckedIOException e) {
            throw e;
        } catch (RuntimeException e) {
            return Analysis.skip(rel, e);
        }
    }

    /** Measures of files below dir. These and the notes on stderr are in the order of the files. */
    List<Measure> measures(Path dir, List<String> files) {
        List<Analysis> analyses = files.parallelStream().map(f -> analyze(dir, f)).toList();
        analyses.stream().map(Analysis::skipped).flatMap(Optional::stream).forEach(System.err::println);
        return analyses.stream().flatMap(a -> a.measures().stream()).toList();
    }
}
