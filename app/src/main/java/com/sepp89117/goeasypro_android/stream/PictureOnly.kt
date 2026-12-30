package com.sepp89117.goeasypro_android.stream

import android.util.SparseArray
import com.google.android.exoplayer2.extractor.Extractor
import com.google.android.exoplayer2.extractor.ExtractorsFactory
import com.google.android.exoplayer2.extractor.ts.DefaultTsPayloadReaderFactory
import com.google.android.exoplayer2.extractor.ts.TsExtractor
import com.google.android.exoplayer2.extractor.ts.TsPayloadReader
import com.google.android.exoplayer2.util.TimestampAdjuster

/**
 * Reads only the picture from the camera's stream, which also has sound and two other tracks. The player starts when
 * every track that it knows of has delivered something, so a silent one would keep the screen black forever.
 */
object PictureOnly : TsPayloadReader.Factory {
    @JvmField
    val EXTRACTORS = ExtractorsFactory { arrayOf<Extractor>(TsExtractor(TsExtractor.MODE_SINGLE_PMT, TimestampAdjuster(0), this)) }

    // Not FLAG_DETECT_ACCESS_UNITS: the cameras mark every picture. With the flag, each mark becomes a picture of its
    // own, which the decoder never finishes; after two seconds these fill it up, and the picture freezes.
    private val all = DefaultTsPayloadReaderFactory(DefaultTsPayloadReaderFactory.FLAG_ALLOW_NON_IDR_KEYFRAMES)

    override fun createInitialPayloadReaders(): SparseArray<TsPayloadReader> = all.createInitialPayloadReaders()

    override fun createPayloadReader(streamType: Int, esInfo: TsPayloadReader.EsInfo): TsPayloadReader? =
        if (streamType == TsExtractor.TS_STREAM_TYPE_H264 || streamType == TsExtractor.TS_STREAM_TYPE_H265)
            all.createPayloadReader(streamType, esInfo)
        else null
}
