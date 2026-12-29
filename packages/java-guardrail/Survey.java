import java.io.IOException;
import java.util.Collection;
import java.util.List;
import java.util.Set;

/** Measures the files of a tree. */
record Survey(Tree tree, Config cfg) {
    /** Metrics of the wanted files, without cycles. */
    Facts metrics(Collection<String> wanted) {
        List<String> files = tree.java(cfg).stream().filter(wanted::contains).toList();
        return new Facts(files, new Analyzer(cfg).measures(tree.dir(), files), Set.of());
    }

    /** Metrics of the wanted files and the cycles of the whole tree. */
    Facts metricsAndCycles(Collection<String> wanted) throws IOException {
        Facts metrics = metrics(wanted);
        return new Facts(metrics.files(), metrics.measures(), PackageCycles.find(tree, cfg));
    }
}
