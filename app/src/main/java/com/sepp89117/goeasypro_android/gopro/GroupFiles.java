package com.sepp89117.goeasypro_android.gopro;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;

/**
 * File names of a burst or time-lapse group. They differ only in the last four digits:
 * G0010001.JPG is photo 1 of group 001, and G0020002.JPG belongs to another group.
 */
public final class GroupFiles {
    private GroupFiles() {
    }

    /** All names from the first to the last photo, or an empty list if the first name doesn't fit the numbers. */
    public static List<String> names(String firstName, int first, int last) {
        int dot = firstName.lastIndexOf('.');
        if (dot < 4 || last < first || last > 9999) return Collections.emptyList();

        String digits = firstName.substring(dot - 4, dot);
        if (!digits.matches("[0-9]{4}") || Integer.parseInt(digits) != first) return Collections.emptyList();

        String before = firstName.substring(0, dot - 4);
        String after = firstName.substring(dot);
        List<String> names = new ArrayList<>();
        for (int i = first; i <= last; i++) names.add(before + String.format(Locale.US, "%04d", i) + after);
        return names;
    }
}
