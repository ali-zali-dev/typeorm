import { Subject } from "../Subject"
import { ObjectLiteral } from "../../common/ObjectLiteral"
import { ObjectUtils } from "../../util/ObjectUtils"
import { QueryRunner } from "../../query-runner/QueryRunner"
import { OrmUtils } from "../../util/OrmUtils"

/**
 * Finds all cascade operations of the given subject and cascade operations of the found cascaded subjects,
 * e.g. builds a cascade tree and creates a subjects for them.
 */
export class CascadesSubjectBuilder {
    // ---------------------------------------------------------------------
    // Constructor
    // ---------------------------------------------------------------------

    constructor(protected allSubjects: Subject[]) {}

    // ---------------------------------------------------------------------
    // Public Methods
    // ---------------------------------------------------------------------

    /**
     * Builds a cascade subjects tree and pushes them in into the given array of subjects.
     */
    build(
        subject: Subject,
        operationType: "save" | "remove" | "soft-remove" | "recover",
    ) {
        subject.metadata
            .extractRelationValuesFromEntity(
                subject.entity!,
                subject.metadata.relations,
            ) // todo: we can create EntityMetadata.cascadeRelations
            .forEach(([relation, relationEntity, relationEntityMetadata]) => {
                // we need only defined values and insert, update, soft-remove, recover, or upsert cascades of the relation should be set
                if (
                    relationEntity === undefined ||
                    relationEntity === null ||
                    (!relation.isCascadeInsert &&
                        !relation.isCascadeUpdate &&
                        !relation.isCascadeSoftRemove &&
                        !relation.isCascadeRecover &&
                        !relation.isCascadeUpsert)
                )
                    return

                // if relation entity is just a relation id set (for example post.tag = 1)
                // then we don't really need to check cascades since there is no object to insert or update
                if (!ObjectUtils.isObject(relationEntity)) return

                // if we already has this entity in list of operated subjects then skip it to avoid recursion
                const alreadyExistRelationEntitySubject =
                    this.findByPersistEntityLike(
                        relationEntityMetadata.target,
                        relationEntity,
                    )
                if (alreadyExistRelationEntitySubject) {
                    if (
                        alreadyExistRelationEntitySubject.canBeInserted ===
                        false
                    )
                        // if its not marked for insertion yet
                        alreadyExistRelationEntitySubject.canBeInserted =
                            (relation.isCascadeInsert === true ||
                                relation.isCascadeUpsert === true) &&
                            operationType === "save"
                    if (
                        alreadyExistRelationEntitySubject.canBeUpdated === false
                    )
                        // if its not marked for update yet
                        alreadyExistRelationEntitySubject.canBeUpdated =
                            (relation.isCascadeUpdate === true ||
                                relation.isCascadeUpsert === true) &&
                            operationType === "save"
                    if (
                        alreadyExistRelationEntitySubject.canBeSoftRemoved ===
                        false
                    )
                        // if its not marked for removal yet
                        alreadyExistRelationEntitySubject.canBeSoftRemoved =
                            relation.isCascadeSoftRemove === true &&
                            operationType === "soft-remove"
                    if (
                        alreadyExistRelationEntitySubject.canBeRecovered ===
                        false
                    )
                        // if its not marked for recovery yet
                        alreadyExistRelationEntitySubject.canBeRecovered =
                            relation.isCascadeRecover === true &&
                            operationType === "recover"
                    return
                }

                // mark subject with what we can do with it
                // and add to the array of subjects to load only if there is no same entity there already
                const relationEntitySubject = new Subject({
                    metadata: relationEntityMetadata,
                    parentSubject: subject,
                    entity: relationEntity,
                    canBeInserted:
                        (relation.isCascadeInsert === true ||
                            relation.isCascadeUpsert === true) &&
                        operationType === "save",
                    canBeUpdated:
                        (relation.isCascadeUpdate === true ||
                            relation.isCascadeUpsert === true) &&
                        operationType === "save",
                    canBeSoftRemoved:
                        relation.isCascadeSoftRemove === true &&
                        operationType === "soft-remove",
                    canBeRecovered:
                        relation.isCascadeRecover === true &&
                        operationType === "recover",
                })
                this.allSubjects.push(relationEntitySubject)

                // go recursively and find other entities we need to insert/update
                this.build(relationEntitySubject, operationType)
            })
    }

    /**
     * Pre-loads existing entities for upsert cascade operations.
     * This method checks if entities with the given primary keys already exist in the database
     * and sets the databaseEntity property for existing entities.
     */
    async preloadUpsertEntities(queryRunner: QueryRunner): Promise<void> {
        // Find all subjects that are part of upsert cascade operations
        const upsertSubjects = this.allSubjects.filter((subject) => {
            return (
                subject.parentSubject &&
                subject.parentSubject.entity &&
                subject.parentSubject.metadata.relations.some((relation) => {
                    const relationValue = relation.getEntityValue(
                        subject.parentSubject!.entity!,
                    )
                    return (
                        relation.isCascadeUpsert &&
                        (relationValue === subject.entity ||
                            (Array.isArray(relationValue) &&
                                relationValue.includes(subject.entity)))
                    )
                })
            )
        })

        if (upsertSubjects.length === 0) return

        // Group subjects by entity metadata target for batch loading
        const subjectGroups = this.groupSubjectsByMetadata(upsertSubjects)

        for (const group of subjectGroups) {
            // Extract IDs from entities that have primary keys set
            const ids: ObjectLiteral[] = []
            const subjectsWithIds: Subject[] = []

            group.subjects.forEach((subject) => {
                const entityId = subject.metadata.getEntityIdMap(subject.entity)
                if (entityId !== null && entityId !== undefined) {
                    ids.push(entityId)
                    subjectsWithIds.push(subject)
                }
            })

            if (ids.length === 0) continue

            // Load existing entities from database
            const existingEntities = await queryRunner.manager
                .getRepository(group.metadata.target)
                .createQueryBuilder()
                .whereInIds(ids)
                .getMany()

            // Match existing entities with subjects and set databaseEntity
            existingEntities.forEach((entity) => {
                const entityId = group.metadata.getEntityIdMap(entity)
                subjectsWithIds.forEach((subject) => {
                    const subjectEntityId = subject.metadata.getEntityIdMap(
                        subject.entity,
                    )
                    if (
                        OrmUtils.compareIds(subjectEntityId, entityId) &&
                        !subject.databaseEntity
                    ) {
                        subject.databaseEntity = entity
                        subject.databaseEntityLoaded = true
                    }
                })
            })
        }
    }

    // ---------------------------------------------------------------------
    // Protected Methods
    // ---------------------------------------------------------------------

    /**
     * Groups subjects by their entity metadata target.
     */
    protected groupSubjectsByMetadata(subjects: Subject[]): {
        metadata: any
        subjects: Subject[]
    }[] {
        const groups: { metadata: any; subjects: Subject[] }[] = []

        subjects.forEach((subject) => {
            let group = groups.find(
                (g) => g.metadata.target === subject.metadata.target,
            )
            if (!group) {
                group = {
                    metadata: subject.metadata,
                    subjects: [],
                }
                groups.push(group)
            }
            group.subjects.push(subject)
        })

        return groups
    }

    /**
     * Finds subject where entity like given subject's entity.
     * Comparison made by entity id.
     */
    protected findByPersistEntityLike(
        entityTarget: Function | string,
        entity: ObjectLiteral,
    ): Subject | undefined {
        return this.allSubjects.find((subject) => {
            if (!subject.entity) return false

            if (subject.entity === entity) return true

            return (
                subject.metadata.target === entityTarget &&
                subject.metadata.compareEntities(
                    subject.entityWithFulfilledIds!,
                    entity,
                )
            )
        })
    }
}
