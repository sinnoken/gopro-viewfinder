package com.sepp89117.goeasypro_android.quick

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class CameraChoiceTest {
    private fun pick(cameras: List<String>, selected: String?) = CameraChoice.pick(cameras, selected) { it }

    @Test fun `a single camera opens without asking`() = assertEquals("A", pick(listOf("A"), null))
    @Test fun `several cameras need a choice`() = assertNull(pick(listOf("A", "B"), null))
    @Test fun `the chosen camera opens`() = assertEquals("B", pick(listOf("A", "B"), "B"))
    @Test fun `a chosen camera that is gone is asked again`() = assertNull(pick(listOf("A", "B"), "C"))
    @Test fun `no camera`() = assertNull(pick(emptyList(), "A"))

    @Test fun `last used comes first and the rest keeps its order`() =
        assertEquals(listOf("C", "A", "B"), CameraChoice.lastUsedFirst(listOf("A", "B", "C"), "C") { it })
}
