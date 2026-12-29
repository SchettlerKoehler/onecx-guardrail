import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.function.Function;
import net.sourceforge.pmd.lang.LanguageVersion;
import net.sourceforge.pmd.lang.document.TextFile;
import net.sourceforge.pmd.lang.java.JavaLanguageModule;
import net.sourceforge.pmd.lang.java.ast.ASTCompilationUnit;

/** PMD's Java language module: reads and parses sources, also from several threads. */
final class PmdLanguage {
    private final PmdParse parser;
    private final LanguageVersion version;

    PmdLanguage() {
        JavaLanguageModule lang = JavaLanguageModule.getInstance();
        this.parser = new PmdParse(lang.createProcessor(lang.newPropertyBundle()));
        this.version = lang.getLatestVersion();
    }

    <T> T read(Path file, Function<ASTCompilationUnit, T> collect) {
        return parser.read(TextFile.forPath(file, StandardCharsets.UTF_8, version), collect);
    }
}
