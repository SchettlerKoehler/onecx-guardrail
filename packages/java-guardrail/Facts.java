import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;

/** The inspected files, and what was measured in the working tree. */
record Facts(List<String> files, List<Measure> measures, Set<String> cycles) {
    Set<String> filesOverLimit() {
        return measures.stream().filter(m -> m.value() > m.limit()).map(Measure::file).collect(Collectors.toSet());
    }
}
