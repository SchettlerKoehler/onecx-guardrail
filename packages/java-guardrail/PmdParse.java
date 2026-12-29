import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.function.Function;
import net.sourceforge.pmd.lang.LanguageProcessor;
import net.sourceforge.pmd.lang.LanguageProcessorRegistry;
import net.sourceforge.pmd.lang.ast.Parser.ParserTask;
import net.sourceforge.pmd.lang.ast.SemanticErrorReporter;
import net.sourceforge.pmd.lang.document.TextDocument;
import net.sourceforge.pmd.lang.document.TextFile;
import net.sourceforge.pmd.lang.java.ast.ASTCompilationUnit;

/** Runs PMD's parser for one document. */
record PmdParse(LanguageProcessor processor) {
    /** Metrics are computed on demand, so the document stays open until the result is there. */
    <T> T read(TextFile file, Function<ASTCompilationUnit, T> collect) {
        try (TextDocument doc = TextDocument.create(file)) {
            ParserTask task = new ParserTask(doc, SemanticErrorReporter.noop(), LanguageProcessorRegistry.singleton(processor));
            return collect.apply((ASTCompilationUnit) processor.services().getParser().parse(task));
        } catch (IOException e) {
            throw new UncheckedIOException(e.getMessage(), e);
        }
    }
}
