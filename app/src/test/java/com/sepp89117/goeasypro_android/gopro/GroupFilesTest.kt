package com.sepp89117.goeasypro_android.gopro

import org.junit.Assert.assertEquals
import org.junit.Test

class GroupFilesTest {
    @Test fun `only the photo number changes, never the group number`() =
        assertEquals(listOf("G0010001.JPG", "G0010002.JPG", "G0010003.JPG"), GroupFiles.names("G0010001.JPG", 1, 3))

    @Test fun `more digits keep the length`() =
        assertEquals(listOf("G0010009.JPG", "G0010010.JPG", "G0010011.JPG"), GroupFiles.names("G0010009.JPG", 9, 11))

    @Test fun `a name that does not match gives nothing, so nothing wrong is deleted`() {
        assertEquals(emptyList<String>(), GroupFiles.names("G0010005.JPG", 1, 3))
        assertEquals(emptyList<String>(), GroupFiles.names("PANO.JPG", 1, 3))
        assertEquals(emptyList<String>(), GroupFiles.names("G0010003.JPG", 3, 1))
    }
}
