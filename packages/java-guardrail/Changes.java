import java.util.List;
import java.util.Set;
import java.util.TreeSet;
import java.util.stream.Collectors;

/** Files that differ from HEAD in the index or in the working tree. */
record Changes(boolean everything, Set<String> files) {
    static final Changes ALL = new Changes(true, Set.of());

    /** Without HEAD, everything is new. */
    static Changes sinceHead(Git git) {
        if (!git.hasHead()) {
            return ALL;
        }
        Set<String> files = new TreeSet<>(git.nul("diff", "--name-only", "--relative", "--no-renames", "-z", "HEAD"));
        files.addAll(git.nul("diff", "--name-only", "--relative", "--no-renames", "-z", "--cached", "HEAD"));
        files.addAll(git.nul("ls-files", "-z", "--others", "--exclude-standard"));
        return new Changes(false, files);
    }

    Set<String> among(List<String> candidates) {
        return candidates.stream().filter(this::contains).collect(Collectors.toSet());
    }

    boolean contains(String file) {
        return everything || files.contains(file);
    }

    boolean none() {
        return !everything && files.isEmpty();
    }
}
