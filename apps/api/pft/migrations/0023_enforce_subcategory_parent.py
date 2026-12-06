# Keep a posting's subcategory a child of that posting's category, in the
# database - the same "enforce the invariant in the database too" stance as
# 0006's zero-sum trigger. A check constraint cannot reach into another table,
# so this is a trigger:
#
#   - on pft_ledgerposting: a non-null subcategory_id must name a subcategory
#     whose category_id equals the posting's own category_id. The serializer
#     (_validate_postings) rejects this first with a clean 400; this catches
#     imports, admin edits, management commands and future bugs.
#   - on pft_subcategory: its category_id may not change while postings still
#     reference it. Moving it would silently re-file history under a different
#     parent category - SubcategorySerializer refuses with a 400 first.
#
# Both are plain BEFORE triggers, not deferred: neither invariant ever needs
# to be temporarily violated mid-transaction the way posting sums do.

from django.db import migrations

CREATE_SQL = r"""
CREATE OR REPLACE FUNCTION pft_check_posting_subcategory() RETURNS trigger AS $$
DECLARE
    parent_id bigint;
BEGIN
    IF NEW.subcategory_id IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT category_id INTO parent_id
    FROM pft_subcategory
    WHERE id = NEW.subcategory_id;

    IF NEW.category_id IS NULL OR parent_id IS DISTINCT FROM NEW.category_id THEN
        RAISE EXCEPTION
            'posting subcategory % does not belong to category %',
            NEW.subcategory_id, NEW.category_id
            USING ERRCODE = '23514',
                  CONSTRAINT = 'ledger_posting_subcategory_parent';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER ledger_posting_subcategory_parent
BEFORE INSERT OR UPDATE OF category_id, subcategory_id ON pft_ledgerposting
FOR EACH ROW EXECUTE FUNCTION pft_check_posting_subcategory();

CREATE OR REPLACE FUNCTION pft_check_subcategory_reparent() RETURNS trigger AS $$
BEGIN
    IF NEW.category_id IS DISTINCT FROM OLD.category_id
       AND EXISTS (SELECT 1 FROM pft_ledgerposting WHERE subcategory_id = OLD.id) THEN
        RAISE EXCEPTION
            'subcategory % is used by postings and cannot move to another category',
            OLD.id
            USING ERRCODE = '23514',
                  CONSTRAINT = 'subcategory_parent_immutable_when_used';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER subcategory_parent_immutable_when_used
BEFORE UPDATE OF category_id ON pft_subcategory
FOR EACH ROW EXECUTE FUNCTION pft_check_subcategory_reparent();
"""

DROP_SQL = r"""
DROP TRIGGER IF EXISTS subcategory_parent_immutable_when_used ON pft_subcategory;
DROP FUNCTION IF EXISTS pft_check_subcategory_reparent();
DROP TRIGGER IF EXISTS ledger_posting_subcategory_parent ON pft_ledgerposting;
DROP FUNCTION IF EXISTS pft_check_posting_subcategory();
"""


class Migration(migrations.Migration):
    dependencies = [
        ("pft", "0022_subcategories_and_reports"),
    ]

    operations = [
        migrations.RunSQL(CREATE_SQL, reverse_sql=DROP_SQL),
    ]
