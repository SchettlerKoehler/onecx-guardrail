import java.io.DataInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/** Finds and reads the files of HEAD, all with a single git process each. */
record GitObjects(Git git) {
    /** Object ids of the files in HEAD below the root, by path. */
    Map<String, String> head() {
        Map<String, String> out = new TreeMap<>();
        for (String entry : git.nul("ls-tree", "-r", "-z", "HEAD")) {
            String[] modeTypeId = entry.split("\t", 2)[0].split(" ");
            out.put(entry.substring(entry.indexOf('\t') + 1), modeTypeId[2]);
        }
        return out;
    }

    List<String> read(List<String> ids) throws IOException {
        if (ids.isEmpty()) {
            return List.of();
        }
        // A file instead of a pipe: git blocks on its output while the ids are still being written.
        Path input = Files.createTempFile("onecx-guardrail-", ".ids");
        try {
            Files.write(input, ids);
            Process process = git.command("cat-file", "--batch").redirectInput(input.toFile()).start();
            try (DataInputStream out = new DataInputStream(process.getInputStream())) {
                return contents(out, ids.size());
            } finally {
                process.onExit().join();
            }
        } finally {
            Files.deleteIfExists(input);
        }
    }

    private static List<String> contents(DataInputStream in, int count) throws IOException {
        List<String> out = new ArrayList<>();
        for (int i = 0; i < count; i++) {
            String header = header(in);
            if (header.endsWith(" missing")) {
                throw new IOException("git cannot read object " + header);
            }
            byte[] content = new byte[Integer.parseInt(header.substring(header.lastIndexOf(' ') + 1))];
            in.readFully(content);
            in.readByte();
            out.add(new String(content, StandardCharsets.UTF_8));
        }
        return out;
    }

    /** "id type size", up to the end of the line. */
    private static String header(InputStream in) throws IOException {
        StringBuilder line = new StringBuilder();
        for (int c = in.read(); c != '\n'; c = in.read()) {
            if (c < 0) {
                throw new IOException("git cat-file ended early");
            }
            line.append((char) c);
        }
        return line.toString();
    }
}
