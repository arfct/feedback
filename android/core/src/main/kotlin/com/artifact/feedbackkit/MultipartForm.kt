package com.artifact.feedbackkit

import java.io.ByteArrayOutputStream
import java.util.UUID

/** A `multipart/form-data` body, as `POST /v1/reports` reads it. */
class MultipartForm(val boundary: String = "FeedbackKit-${UUID.randomUUID().toString().uppercase()}") {
    class Part(val name: String, val filename: String?, val contentType: String?, val data: ByteArray) {
        val text: String get() = data.toString(Charsets.UTF_8)
    }

    private val _parts = mutableListOf<Part>()
    val parts: List<Part> get() = _parts

    val contentType: String get() = "multipart/form-data; boundary=$boundary"

    fun add(name: String, value: String) {
        _parts += Part(name, null, null, value.toByteArray(Charsets.UTF_8))
    }

    fun add(name: String, filename: String, contentType: String, data: ByteArray) {
        _parts += Part(name, filename, contentType, data)
    }

    fun encoded(): ByteArray {
        val body = ByteArrayOutputStream()
        for (part in _parts) {
            val head = StringBuilder("--$boundary\r\nContent-Disposition: form-data; name=\"${escape(part.name)}\"")
            part.filename?.let { head.append("; filename=\"${escape(it)}\"") }
            head.append("\r\n")
            part.contentType?.let { head.append("Content-Type: $it\r\n") }
            head.append("\r\n")
            body.write(head.toString().toByteArray(Charsets.UTF_8))
            body.write(part.data)
            body.write("\r\n".toByteArray())
        }
        body.write("--$boundary--\r\n".toByteArray())
        return body.toByteArray()
    }

    companion object {
        /** Quotes and line breaks can't appear inside a quoted parameter. */
        internal fun escape(value: String) = value.replace("\"", "%22").replace("\r", "%0D").replace("\n", "%0A")

        /** Splits an encoded body back into parts; the tests use it to check what was sent. */
        fun decode(body: ByteArray, boundary: String): List<Part> {
            val delimiter = "--$boundary".toByteArray()
            val sections = mutableListOf<ByteArray>()
            var cursor = 0
            var first = true
            while (true) {
                val at = indexOf(body, delimiter, cursor)
                if (at < 0) break
                if (!first) sections += body.copyOfRange(cursor, at)
                first = false
                cursor = at + delimiter.size
            }
            val crlf = "\r\n".toByteArray()
            val parts = mutableListOf<Part>()
            for (section in sections) {
                var chunk = section
                if (chunk.size >= 2 && chunk[0] == crlf[0] && chunk[1] == crlf[1]) chunk = chunk.copyOfRange(2, chunk.size)
                if (chunk.size >= 2 && chunk[chunk.size - 2] == crlf[0] && chunk[chunk.size - 1] == crlf[1]) chunk = chunk.copyOfRange(0, chunk.size - 2)
                val split = indexOf(chunk, "\r\n\r\n".toByteArray(), 0)
                if (split < 0) continue
                val head = chunk.copyOfRange(0, split).toString(Charsets.UTF_8)
                val data = chunk.copyOfRange(split + 4, chunk.size)
                var name = ""
                var filename: String? = null
                var type: String? = null
                for (line in head.split("\r\n")) {
                    if (line.lowercase().startsWith("content-disposition:")) {
                        name = parameter("name", line) ?: ""
                        filename = parameter("filename", line)
                    } else if (line.lowercase().startsWith("content-type:")) {
                        type = line.substring("content-type:".length).trim()
                    }
                }
                parts += Part(name, filename, type, data)
            }
            return parts
        }

        private fun parameter(key: String, line: String): String? {
            val marker = "; $key=\""
            val start = line.indexOf(marker).takeIf { it >= 0 } ?: return null
            val rest = line.substring(start + marker.length)
            val end = rest.indexOf('"').takeIf { it >= 0 } ?: return null
            return rest.substring(0, end)
        }

        private fun indexOf(data: ByteArray, needle: ByteArray, from: Int): Int {
            outer@ for (i in from..data.size - needle.size) {
                for (j in needle.indices) if (data[i + j] != needle[j]) continue@outer
                return i
            }
            return -1
        }
    }
}
