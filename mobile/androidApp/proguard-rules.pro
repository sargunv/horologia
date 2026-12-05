# Keep kotlinx.serialization serializers and Ktor classes
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.AnnotationsKt
-keepclassmembers class kotlinx.serialization.json.** {
    *** Companion;
}
-keepclasseswithmembers class kotlinx.serialization.json.** {
    kotlinx.serialization.KSerializer serializer(...);
}
-keep,includedescriptorclasses class dev.sargunv.horologia.shared.model.**$$serializer { *; }
-keepclassmembers class dev.sargunv.horologia.shared.model.** {
    *** Companion;
}
-keepclasseswithmembers class dev.sargunv.horologia.shared.model.** {
    kotlinx.serialization.KSerializer serializer(...);
}
