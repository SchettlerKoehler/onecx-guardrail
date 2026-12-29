import java.io.IOException;

/** One guardrail execution: collect, compare with the previous state, report. */
final class Run {
    private final OnecxGuardrail o;
    private final Git git;
    private final Config cfg;

    Run(OnecxGuardrail o) throws IOException {
        this.o = o;
        this.git = Git.discover(o.root);
        this.cfg = Config.resolve(o.config, git.root());
    }

    int execute() throws IOException {
        Changes changes = o.strict || o.initBaseline ? Changes.ALL : Changes.sinceHead(git);
        Previous previous = new Previous(o, git, cfg);
        Facts facts = new Gatherer(o, git, cfg).gather(previous.isHead() ? changes : Changes.ALL);
        if (o.initBaseline) {
            BaselineWriter.write(Baseline.of(facts), o.baseline != null ? o.baseline : git.defaultBaseline());
            return 0;
        }
        return new Output(o).print(new Checks(o, git, cfg, changes).run(facts, previous.load(facts)), facts.files().size());
    }
}
