import sys
sys.path.append("/Users/martinshin/projects/aetherphotos-desktop/backend")
from db import PhotosRegistry
from dedup import Deduplicator

registry = PhotosRegistry("/Volumes/T9_2T/Centralized Photos/registry.db")
deduplicator = Deduplicator(registry)
deduplicator.process_duplicates()
print("Done deduplicating!")
