import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.function.Predicate;

/** Extracts the HEAD version of files below the root into a directory. */
record HeadTree(Git git) {
    /** The tree has the paths of all files, but only the wanted ones are written. */
    Tree extract(Path tmp, Predicate<String> wanted) throws IOException {
        GitObjects git = new GitObjects(this.git);
        Map<String, String> objects = git.head();
        List<String> files = objects.keySet().stream().filter(wanted).toList();
        List<String> contents = git.read(files.stream().map(objects::get).toList());
        for (int i = 0; i < files.size(); i++) {
            Path file = tmp.resolve(files.get(i));
            Files.createDirectories(file.getParent());
            Files.writeString(file, contents.get(i), StandardCharsets.UTF_8);
        }
        return new Tree(tmp, objects.keySet());
    }
}
